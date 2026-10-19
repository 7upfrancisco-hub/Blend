import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { canAccess } from "../src/lib/permissions";

// Roles y permisos, etapa 5: menú operativo. La cocina marca productos y adicionales como
// disponibles / agotados y NADA más. Crea locales temporales (zz-roles5-), los prueba contra un
// `next dev` ya levantado y los borra:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-etapa5.mts

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.cookie = `${SESSION_COOKIE}=${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, location: res.headers.get("location") ?? "" };
}

const tenantIds: string[] = [];
try {
  // ----- 1. Reglas puras ---------------------------------------------------------------------------------
  check("cocina: GET y PATCH del menú operativo permitidos", canAccess("KITCHEN", "GET", "/api/admin/menu-availability") && canAccess("KITCHEN", "PATCH", "/api/admin/menu-availability"));
  check("cocina: ni POST ni DELETE sobre el menú operativo", !canAccess("KITCHEN", "POST", "/api/admin/menu-availability") && !canAccess("KITCHEN", "DELETE", "/api/admin/menu-availability"));
  check("cocina: abre /admin/menu-operativo pero no /admin/productos ni /admin/adicionales", canAccess("KITCHEN", "GET", "/admin/menu-operativo") && !canAccess("KITCHEN", "GET", "/admin/productos") && !canAccess("KITCHEN", "GET", "/admin/adicionales"));

  // ----- 2. Datos -----------------------------------------------------------------------------------------
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const a = await prisma.tenant.create({ data: { slug: `zz-roles5-a-${stamp}`, name: "zz roles5 A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-roles5-b-${stamp}`, name: "zz roles5 B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  const mkUser = (tenantId: string, name: string, role: "MANAGER" | "KITCHEN") => prisma.user.create({ data: { tenantId, username: `zz5-${name}-${stamp}`, name: `Nombre ${name}`, passwordHash: hash, role } });
  const manager = await mkUser(a.id, "g", "MANAGER");
  const kitchen = await mkUser(a.id, "c", "KITCHEN");
  const kitchenB = await mkUser(b.id, "cb", "KITCHEN");
  const tok = (u: { username: string }, tenantId: string) => createSessionToken({ sub: u.username, tenantId });
  const tM = await tok(manager, a.id);
  const tK = await tok(kitchen, a.id);
  const tKB = await tok(kitchenB, b.id);

  const catA = await prisma.category.create({ data: { tenantId: a.id, name: "Helados" } });
  const catB = await prisma.category.create({ data: { tenantId: b.id, name: "Otra" } });
  const torta = await prisma.product.create({ data: { tenantId: a.id, categoryId: catA.id, name: "Torta helada", price: 9000, order: 1 } });
  const cucu = await prisma.product.create({ data: { tenantId: a.id, categoryId: catA.id, name: "Cucurucho", price: 1000, order: 2 } });
  const prodB = await prisma.product.create({ data: { tenantId: b.id, categoryId: catB.id, name: "Producto de B", price: 500 } });
  const groupA = await prisma.modifierGroup.create({ data: { tenantId: a.id, name: "Salsas", type: "MULTIPLE", min: 0, max: 2, options: { create: [{ title: "Chocolate", price: 100 }, { title: "Dulce de leche", price: 150 }] } }, include: { options: true } });
  const groupOff = await prisma.modifierGroup.create({ data: { tenantId: a.id, name: "Grupo apagado por el gerente", type: "MULTIPLE", min: 0, max: 1, active: false, options: { create: [{ title: "Oculto" }] } } });
  const groupB = await prisma.modifierGroup.create({ data: { tenantId: b.id, name: "Salsas B", type: "MULTIPLE", min: 0, max: 1, options: { create: [{ title: "De B" }] } }, include: { options: true } });
  await prisma.productModifierGroup.create({ data: { productId: cucu.id, groupId: groupA.id, order: 0 } });
  const choco = groupA.options.find((o) => o.title === "Chocolate")!;
  void groupOff;

  // Un pedido ya aceptado que lleva la torta (no se debe tocar al marcarla agotada).
  const period = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
  const accepted = await prisma.order.create({
    data: {
      tenantId: a.id, number: 7001, numberPeriod: period, orderType: "PICKUP", customerFirstName: "Cli", customerLastName: "Zz", customerPhone: "5491100000000", total: 9000, status: "IN_PROGRESS",
      items: { create: [{ productId: torta.id, productName: "Torta helada", price: 9000, quantity: 1 }] },
    },
  });

  const audit = (extra: Record<string, unknown> = {}) => prisma.auditLog.findMany({ where: { tenantId: a.id, entityType: "MENU", ...extra }, orderBy: { createdAt: "asc" } });

  // ----- 3. Lista ---------------------------------------------------------------------------------------------
  check("sin sesión: 401", (await call(null, "GET", "/api/admin/menu-availability")).status === 401);
  const list = await call(tK, "GET", "/api/admin/menu-availability");
  check("cocina ve la lista", list.status === 200 && list.json.categories.length === 1);
  check("lista los productos con su estado", list.json.categories[0].products.map((p: any) => `${p.name}:${p.available}`).join() === "Torta helada:true,Cucurucho:true", JSON.stringify(list.json.categories));
  check("lista los adicionales de grupos activos (y no los de grupos apagados)", list.json.groups.length === 1 && list.json.groups[0].name === "Salsas" && list.json.groups[0].options.length === 2, JSON.stringify(list.json.groups));
  check("la respuesta NO trae precios ni costos ni importes", !/price|cost|\$|precio/i.test(list.text), list.text.slice(0, 150));
  check("no se cuela nada de OTRO local", !list.text.includes("Producto de B") && !list.text.includes("De B"));

  // ----- 4. Marcar agotado / disponible -----------------------------------------------------------------------------
  const off = await call(tK, "PATCH", "/api/admin/menu-availability", { type: "product", id: torta.id, available: false });
  check("cocina marca la torta como agotada", off.status === 200 && off.json.available === false && (await prisma.product.findUnique({ where: { id: torta.id } }))?.available === false);
  let rows = await audit({ entityId: torta.id });
  check("queda auditado: quién, rol, antes y después", rows.length === 1 && rows[0].action === "PRODUCT_AVAILABILITY" && rows[0].actorUsername === kitchen.username && rows[0].actorRole === "KITCHEN" && (rows[0].before as any).available === true && (rows[0].after as any).available === false && rows[0].entityLabel === "Producto Torta helada", JSON.stringify(rows[0]));
  await call(tK, "PATCH", "/api/admin/menu-availability", { type: "product", id: torta.id, available: false });
  check("repetir la misma orden no cambia ni registra nada", (await audit({ entityId: torta.id })).length === 1);

  const pub = await call(null, "GET", `/api/${a.slug}/menu`);
  check("la carta pública ya no muestra la torta", pub.status === 200 && !pub.text.includes("Torta helada") && pub.text.includes("Cucurucho"));
  const staffMenu = await call(tK, "GET", "/api/admin/menu");
  check("la toma de pedidos del local tampoco la ofrece", staffMenu.status === 200 && !staffMenu.text.includes("Torta helada"));
  const order1 = await call(tK, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Mostrador", paymentMethod: "CASH", items: [{ productId: torta.id, quantity: 1 }] });
  check("no se puede cargar un pedido con el producto agotado", order1.status === 400 && /disponible/i.test(order1.json?.error ?? ""), `${order1.status} ${order1.json?.error}`);
  check("el pedido ya aceptado que lo llevaba NO se modificó", (await prisma.order.findUnique({ where: { id: accepted.id }, include: { items: true } }))?.status === "IN_PROGRESS" && (await prisma.orderItem.count({ where: { orderId: accepted.id } })) === 1);
  const lst2 = await call(tK, "GET", "/api/admin/menu-availability");
  check("la lista de cocina lo muestra como agotado", lst2.json.categories[0].products.find((p: any) => p.id === torta.id).available === false);

  const on = await call(tK, "PATCH", "/api/admin/menu-availability", { type: "product", id: torta.id, available: true });
  check("cocina la vuelve a habilitar", on.status === 200 && (await prisma.product.findUnique({ where: { id: torta.id } }))?.available === true && (await audit({ entityId: torta.id })).length === 2);
  check("y la carta pública la vuelve a mostrar", (await call(null, "GET", `/api/${a.slug}/menu`)).text.includes("Torta helada"));
  check("se puede cargar un pedido con ella otra vez", (await call(tK, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Mostrador", paymentMethod: "CASH", items: [{ productId: torta.id, quantity: 1 }] })).status === 201);

  // ----- 5. Adicionales -------------------------------------------------------------------------------------------------
  const offOpt = await call(tK, "PATCH", "/api/admin/menu-availability", { type: "option", id: choco.id, available: false });
  check("cocina marca el adicional como agotado", offOpt.status === 200 && (await prisma.modifierOption.findUnique({ where: { id: choco.id } }))?.active === false);
  rows = await audit({ entityId: choco.id });
  check("el adicional queda auditado con su grupo", rows.length === 1 && rows[0].action === "OPTION_AVAILABILITY" && rows[0].entityLabel === "Adicional Chocolate (Salsas)", rows[0]?.entityLabel ?? "");
  const withOpt = await call(tK, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Mostrador", paymentMethod: "CASH", items: [{ productId: cucu.id, quantity: 1, optionIds: [choco.id] }] });
  check("no se puede pedir un adicional agotado", withOpt.status === 400, `${withOpt.status} ${withOpt.json?.error}`);
  await call(tK, "PATCH", "/api/admin/menu-availability", { type: "option", id: choco.id, available: true });
  check("al reactivarlo se puede pedir otra vez", (await call(tK, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Mostrador", paymentMethod: "CASH", items: [{ productId: cucu.id, quantity: 1, optionIds: [choco.id] }] })).status === 201);

  // ----- 6. Validaciones y aislamiento entre locales ------------------------------------------------------------------
  for (const bad of [{}, { type: "product", id: torta.id }, { type: "product", id: torta.id, available: "no" }, { type: "group", id: torta.id, available: false }, { type: "product", id: "", available: false }]) {
    check(`datos inválidos ${JSON.stringify(bad)} → 400`, (await call(tK, "PATCH", "/api/admin/menu-availability", bad)).status === 400);
  }
  check("un id que no existe → 404", (await call(tK, "PATCH", "/api/admin/menu-availability", { type: "product", id: "no-existe", available: false })).status === 404);
  const cross = await call(tK, "PATCH", "/api/admin/menu-availability", { type: "product", id: prodB.id, available: false });
  check("un producto de OTRO local → 404 y no se toca", cross.status === 404 && (await prisma.product.findUnique({ where: { id: prodB.id } }))?.available === true);
  const crossOpt = await call(tK, "PATCH", "/api/admin/menu-availability", { type: "option", id: groupB.options[0].id, available: false });
  check("un adicional de OTRO local → 404 y no se toca", crossOpt.status === 404 && (await prisma.modifierOption.findUnique({ where: { id: groupB.options[0].id } }))?.active === true);
  const kb = await call(tKB, "PATCH", "/api/admin/menu-availability", { type: "product", id: torta.id, available: false });
  check("y al revés: la cocina del otro local no toca el nuestro", kb.status === 404 && (await prisma.product.findUnique({ where: { id: torta.id } }))?.available === true);
  check("el type (product / option) no se puede confundir con el id del otro tipo", (await call(tK, "PATCH", "/api/admin/menu-availability", { type: "option", id: torta.id, available: false })).status === 404);

  // ----- 7. La cocina solo puede esto, no el catálogo --------------------------------------------------------------------
  check("cocina no puede editar productos (403)", (await call(tK, "PATCH", `/api/admin/products/${cucu.id}`, { price: 1 })).status === 403 && (await call(tK, "PATCH", `/api/admin/products/${cucu.id}`, { available: false })).status === 403);
  check("cocina no puede crear ni borrar productos (403)", (await call(tK, "POST", "/api/admin/products", { name: "X", price: 1 })).status === 403 && (await call(tK, "DELETE", `/api/admin/products/${cucu.id}`)).status === 403);
  check("cocina no puede editar adicionales (403)", (await call(tK, "GET", "/api/admin/modifier-groups")).status === 403 && (await call(tK, "PATCH", `/api/admin/modifier-groups/${groupA.id}`, { name: "X" })).status === 403);
  check("el catálogo quedó intacto", (await prisma.product.findUnique({ where: { id: cucu.id } }))?.price === 1000 && (await prisma.modifierGroup.findUnique({ where: { id: groupA.id } }))?.name === "Salsas");
  check("pantalla: cocina abre el menú operativo", (await call(tK, "GET", "/admin/menu-operativo")).status === 200);
  check("pantalla: cocina no abre productos ni adicionales", (await call(tK, "GET", "/admin/productos")).location.endsWith("/acceso-restringido") && (await call(tK, "GET", "/admin/adicionales")).location.endsWith("/acceso-restringido"));

  // ----- 8. Concurrencia ------------------------------------------------------------------------------------------------------
  const before = (await audit({ entityId: cucu.id })).length;
  const burst = await Promise.all(Array.from({ length: 8 }, () => call(tK, "PATCH", "/api/admin/menu-availability", { type: "product", id: cucu.id, available: false })));
  check("8 órdenes simultáneas de 'agotado': todas OK y queda UN solo registro", burst.every((r) => r.status === 200) && (await audit({ entityId: cucu.id })).length === before + 1 && (await prisma.product.findUnique({ where: { id: cucu.id } }))?.available === false, `registros nuevos: ${(await audit({ entityId: cucu.id })).length - before}`);
  const mixed = await Promise.all(Array.from({ length: 10 }, (_, i) => call(i % 2 ? tK : tM, "PATCH", "/api/admin/menu-availability", { type: "product", id: cucu.id, available: i % 2 === 0 })));
  const finalState = (await prisma.product.findUnique({ where: { id: cucu.id } }))?.available;
  const trail = await audit({ entityId: cucu.id });
  // El último registro tiene que coincidir con el estado final: el registro nunca contradice a la base.
  check("órdenes opuestas a la vez: sin errores, y el último registro coincide con el estado final", mixed.every((r) => r.status === 200) && (trail[trail.length - 1].after as any).available === finalState, `final=${finalState}`);
  check("cada registro es un cambio real (antes ≠ después)", trail.every((r) => (r.before as any).available !== (r.after as any).available));

  // ----- 9. Consulta del gerente ------------------------------------------------------------------------------------------------
  const q = await call(tM, "GET", "/api/admin/audit?type=MENU&limit=200");
  check("el gerente ve estos cambios filtrando por Menú", q.status === 200 && q.json.entries.length === (await audit()).length && q.json.entries.every((e: any) => e.entityType === "MENU"));
  check("el gerente también puede usar el menú operativo", (await call(tM, "PATCH", "/api/admin/menu-availability", { type: "product", id: torta.id, available: false })).status === 200);
} catch (err) {
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-roles5-" } } });
  const leftU = await prisma.user.count({ where: { username: { startsWith: "zz5-" } } });
  const leftL = await prisma.auditLog.count({ where: { actorUsername: { startsWith: "zz5-" } } });
  results.push(`${left === 0 && leftU === 0 && leftL === 0 ? "OK  " : "FAIL"} limpieza: locales=${left} usuarios=${leftU} registros=${leftL} de prueba restantes`);
  if (left !== 0 || leftU !== 0 || leftL !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
