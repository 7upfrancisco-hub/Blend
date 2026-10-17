import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { setConsent } from "../src/lib/marketing-consent";
import { GET as listRoute, POST as createRoute } from "../src/app/api/admin/marketing/segments/route";
import { POST as previewRoute } from "../src/app/api/admin/marketing/segments/preview/route";
import { PATCH as patchRoute, DELETE as deleteRoute } from "../src/app/api/admin/marketing/segments/[id]/route";
import { POST as duplicateRoute } from "../src/app/api/admin/marketing/segments/[id]/duplicate/route";

// Etapa 3 de Blend Marketing: audiencias con datos reales de la base. Crea dos locales
// temporales (zz-mk3-), los prueba y los borra. Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa3.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type Handler = (req: Request, ctx: { params: { id: string } }) => Promise<Response>;
async function call(handler: Handler, tenantId: string, opts: { body?: unknown; id?: string } = {}) {
  const res = await handler(
    new Request("http://x/api/admin/marketing/segments", {
      method: opts.body ? "POST" : "GET",
      headers: { "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }),
    { params: { id: opts.id ?? "" } }
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const inactive = { match: "all", conditions: [{ type: "lastOrder", when: "olderThan", days: 30 }] };
const stamp = Date.now();
const ids: string[] = [];
try {
  const a = await prisma.tenant.create({ data: { slug: `zz-mk3-a-${stamp}`, name: "zz mk3 A" } });
  const b = await prisma.tenant.create({ data: { slug: `zz-mk3-b-${stamp}`, name: "zz mk3 B" } });
  ids.push(a.id, b.id);
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });

  const catA = await prisma.category.create({ data: { name: "Helados", tenantId: a.id } });
  const prodA = await prisma.product.create({ data: { name: "Cucurucho", price: 1000, categoryId: catA.id, tenantId: a.id } });
  const catB = await prisma.category.create({ data: { name: "Otra", tenantId: b.id } });
  const prodB = await prisma.product.create({ data: { name: "Ajeno", price: 1000, categoryId: catB.id, tenantId: b.id } });

  let n = 0;
  async function customer(tenantId: string, phone: string, firstName: string, email: string | null) {
    return prisma.customer.create({ data: { tenantId, phone, firstName, lastName: "Z", email } });
  }
  async function order(
    tenantId: string,
    customerId: string,
    opts: { status: "DELIVERED" | "CANCELLED" | "PENDING"; daysAgo: number; total: number; productId?: string; noDeliveredAt?: boolean }
  ) {
    n++;
    return prisma.order.create({
      data: {
        tenantId,
        customerId,
        number: n,
        numberPeriod: "2026-10",
        orderType: "PICKUP",
        customerFirstName: "Z",
        customerLastName: "Z",
        customerPhone: "5491100000000",
        total: opts.total,
        status: opts.status,
        createdAt: ago(opts.daysAgo),
        deliveredAt: opts.status === "DELIVERED" && !opts.noDeliveredAt ? ago(opts.daysAgo) : null,
        ...(opts.productId
          ? { items: { create: [{ productId: opts.productId, productName: "x", price: opts.total, quantity: 1 }] } }
          : {}),
      },
    });
  }

  // Local A
  const ana = await customer(a.id, "5491100000001", "Ana", "ana@example.com"); // inactiva (45 días), con consentimiento
  const beto = await customer(a.id, "5491100000002", "Beto", "beto@example.com"); // inactivo (60 días, pedido viejo sin fecha de entrega), sin consentimiento
  const cami = await customer(a.id, "5491100000003", "Cami", "cami@example.com"); // pidió ayer
  const dani = await customer(a.id, "5491100000004", "Dani", "dani@example.com"); // solo pedidos cancelados/pendientes
  await order(a.id, ana.id, { status: "DELIVERED", daysAgo: 45, total: 5000, productId: prodA.id });
  await order(a.id, beto.id, { status: "DELIVERED", daysAgo: 60, total: 4000, noDeliveredAt: true });
  await order(a.id, cami.id, { status: "DELIVERED", daysAgo: 1, total: 7000 });
  await order(a.id, dani.id, { status: "CANCELLED", daysAgo: 90, total: 9000 });
  await order(a.id, dani.id, { status: "PENDING", daysAgo: 2, total: 9000 });
  await setConsent({ tenantId: a.id, customerId: ana.id, channel: "EMAIL", status: "GRANTED", source: "MANUAL", evidence: "prueba", actor: "zz" });
  await setConsent({ tenantId: a.id, customerId: cami.id, channel: "EMAIL", status: "REVOKED", source: "MANUAL", evidence: "prueba", actor: "zz" }).catch(() => {});

  // Local B (con un cliente inactivo que A nunca debe ver)
  const bob = await customer(b.id, "5491100000001", "Bob", "bob@example.com");
  await order(b.id, bob.id, { status: "DELIVERED", daysAgo: 100, total: 3000 });

  // 1. Gate
  let r = await call(listRoute as Handler, b.id);
  check("sin la integración activa: 409", r.status === 409);

  // 2. Listado con audiencias sugeridas calculadas con datos reales
  r = await call(listRoute as Handler, a.id);
  const preset = (key: string) => r.body.presets.find((p: any) => p.key === key);
  check("listado: 4 clientes en total (solo los de A)", r.status === 200 && r.body.totalCustomers === 4);
  check("sugerida 'inactivos 30 días': Ana y Beto (cancelados/pendientes no cuentan; sin fecha de entrega usa la de creación)", preset("inactive-30")?.matched === 2, String(preset("inactive-30")?.matched));
  check("sugerida 'primera compra': Cami", preset("first-purchase")?.matched === 1, String(preset("first-purchase")?.matched));
  check("catálogo del local solo trae sus productos y categorías", r.body.catalog.products.length === 1 && r.body.catalog.products[0].id === prodA.id && r.body.catalog.categories.length === 1);

  // 3. Vista previa
  r = await call(previewRoute as Handler, a.id, { body: { filter: inactive, channel: "EMAIL" } });
  check("preview inactivos por email: 2 cumplen, 1 puede recibir (Ana)", r.status === 200 && r.body.matched === 2 && r.body.eligible === 1, JSON.stringify({ m: r.body.matched, e: r.body.eligible }));
  check("preview: Beto queda afuera por no haber aceptado", r.body.excluded?.no_consent === 1);
  check("preview: no expone teléfonos ni emails", !JSON.stringify(r.body).match(/@example|54911/));
  r = await call(previewRoute as Handler, a.id, { body: { filter: { match: "all", conditions: [] }, channel: null } });
  check("preview sin canal: todos los clientes y sin elegibilidad", r.body.matched === 4 && r.body.eligible === null);
  r = await call(previewRoute as Handler, a.id, { body: { filter: { match: "all", conditions: [{ type: "ordersCount", op: "eq", value: 0 }] }, channel: null } });
  check("clientes sin pedidos completados: Dani (solo cancelado y pendiente)", r.body.matched === 1 && r.body.customers[0].name.startsWith("Dani"));
  r = await call(previewRoute as Handler, a.id, { body: { filter: { match: "all", conditions: [{ type: "boughtProduct", bought: true, productIds: [prodA.id] }] }, channel: null } });
  check("compró el producto: Ana", r.body.matched === 1 && r.body.customers[0].name.startsWith("Ana"));
  r = await call(previewRoute as Handler, b.id, { body: { filter: inactive, channel: "EMAIL" } });
  check("preview de B sin la integración: 409", r.status === 409);

  // 4. Guardar, nombre repetido, filtros inválidos, referencias ajenas
  r = await call(createRoute as Handler, a.id, { body: { name: "Los que se fueron", description: "d", filter: inactive } });
  const segId = r.body?.id as string;
  check("crear audiencia: 201", r.status === 201 && !!segId);
  r = await call(createRoute as Handler, a.id, { body: { name: "Los que se fueron", filter: inactive } });
  check("nombre repetido: 409", r.status === 409, r.body?.error);
  r = await call(createRoute as Handler, a.id, { body: { name: "  ", filter: inactive } });
  check("nombre vacío: 400 en castellano", r.status === 400 && /nombre/i.test(r.body.error), r.body?.error);
  r = await call(createRoute as Handler, a.id, { body: { name: "Mala", filter: { match: "all", conditions: [{ type: "lastOrder", when: "olderThan", days: -1 }] } } });
  check("filtro inválido: 400", r.status === 400);
  r = await call(createRoute as Handler, a.id, { body: { name: "Ajena", filter: { match: "all", conditions: [{ type: "boughtProduct", bought: true, productIds: [prodB.id] }] } } });
  check("producto de OTRO local en el filtro: 400", r.status === 400 && /no existe en tu local/.test(r.body.error), r.body?.error);
  r = await call(listRoute as Handler, a.id);
  const saved = r.body.segments.find((s: any) => s.id === segId);
  check("la audiencia guardada se recalcula con datos reales (2 clientes)", saved?.matched === 2);

  // 5. Editar y duplicar
  r = await call(patchRoute as Handler, a.id, { id: segId, body: { name: "Los que se fueron", filter: { match: "all", conditions: [{ type: "lastOrder", when: "olderThan", days: 50 }] } } });
  check("editar: ahora solo Beto (60 días)", r.status === 200);
  r = await call(listRoute as Handler, a.id);
  check("editada: 1 cliente", r.body.segments.find((s: any) => s.id === segId)?.matched === 1);
  r = await call(duplicateRoute as Handler, a.id, { id: segId, body: {} });
  const dupId = r.body?.id as string;
  check("duplicar: 'Los que se fueron (copia)'", r.status === 201 && r.body.name === "Los que se fueron (copia)", r.body?.name);
  r = await call(duplicateRoute as Handler, a.id, { id: segId, body: {} });
  check("duplicar otra vez: '(copia 2)'", r.status === 201 && r.body.name === "Los que se fueron (copia 2)", r.body?.name);

  // 6. Aislamiento: B (aun con la integración) no toca lo de A
  await activateIntegration(b.id, "marketing", { billingStartsAt: null });
  r = await call(listRoute as Handler, b.id);
  check("B no ve las audiencias de A", r.status === 200 && r.body.segments.length === 0 && r.body.totalCustomers === 1);
  r = await call(patchRoute as Handler, b.id, { id: segId, body: { name: "Robada", filter: inactive } });
  check("B no puede editar una audiencia de A (404)", r.status === 404);
  r = await call(deleteRoute as Handler, b.id, { id: segId, body: undefined });
  check("B no puede borrar una audiencia de A (404)", r.status === 404);
  r = await call(duplicateRoute as Handler, b.id, { id: segId, body: {} });
  check("B no puede duplicar una audiencia de A (404)", r.status === 404);
  r = await call(previewRoute as Handler, b.id, { body: { filter: inactive, channel: null } });
  check("B solo cuenta a sus propios clientes (Bob)", r.body.matched === 1 && r.body.totalCustomers === 1);
  check("la audiencia de A sigue intacta", !!(await prisma.marketingSegment.findFirst({ where: { id: segId, tenantId: a.id, name: "Los que se fueron" } })));

  // 7. Un filtro guardado que ya no se puede leer no se calcula (no pasa a 'todos los clientes')
  await prisma.marketingSegment.update({ where: { id: dupId }, data: { filter: { match: "all", conditions: [{ type: "tipoViejo" }] } } });
  r = await call(listRoute as Handler, a.id);
  const broken = r.body.segments.find((s: any) => s.id === dupId);
  check("filtro ilegible: filter=null y matched=null", broken?.filter === null && broken?.matched === null);
  r = await call(duplicateRoute as Handler, a.id, { id: dupId, body: {} });
  check("filtro ilegible: no se puede duplicar (409)", r.status === 409);

  // 8. Borrar
  r = await call(deleteRoute as Handler, a.id, { id: dupId, body: undefined });
  check("borrar: 204", r.status === 204);

  // 9. Registro de auditoría
  const audit = await prisma.marketingAuditLog.findMany({ where: { tenantId: a.id }, orderBy: { createdAt: "asc" } });
  const actions = audit.map((x) => x.action);
  check("auditoría: crear, editar, duplicar x2 y borrar con el usuario", actions.includes("segment.create") && actions.includes("segment.update") && actions.filter((x) => x === "segment.duplicate").length === 2 && actions.includes("segment.delete") && audit.every((x) => x.actor === "zz-tester"), actions.join(","));
  check("auditoría: B no tiene entradas de A", (await prisma.marketingAuditLog.count({ where: { tenantId: b.id } })) === 0);
} catch (err) {
  failed++;
  results.push("FAIL excepción: " + (err as Error).stack);
} finally {
  if (ids.length) await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-mk3-" } } });
  results.push(`limpieza: quedan ${left} locales zz-mk3`);
  console.log(results.join("\n"));
  console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
  await prisma.$disconnect();
}
