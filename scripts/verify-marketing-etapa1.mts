import { prisma } from "../src/lib/prisma";
import { activateIntegration, listForLocal, requestIntegration } from "../src/lib/integrations";
import { GET } from "../src/app/api/admin/marketing/route";

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

async function call(tenantId: string) {
  const res = await GET(new Request("http://x/api/admin/marketing", { headers: { "x-tenant-id": tenantId } }));
  return { status: res.status, body: (await res.json()) as any };
}

const stamp = Date.now();
const ids: string[] = [];
try {
  const a = await prisma.tenant.create({ data: { slug: `zz-mk-a-${stamp}`, name: "zz mk A" } });
  const b = await prisma.tenant.create({ data: { slug: `zz-mk-b-${stamp}`, name: "zz mk B" } });
  ids.push(a.id, b.id);

  await prisma.customer.createMany({
    data: [
      { tenantId: a.id, phone: "5491100000001", firstName: "Ana", email: "ana@example.com" },
      { tenantId: a.id, phone: "5491100000002", firstName: "Beto", email: "" },
      { tenantId: a.id, phone: "5491100000003", firstName: "Cami", email: "cami@example.com" },
      { tenantId: b.id, phone: "5491100000001", firstName: "Dani", email: "dani@example.com" },
    ],
  });

  // 1. Sin la integración activa: 409.
  let r = await call(a.id);
  check("sin integración activa responde 409", r.status === 409, `status ${r.status}`);

  // 2. La integración nace oculta: el local no puede pedirla por su cuenta.
  // (Solo si el catálogo real la tiene oculta: Blend puede mostrarla cuando quiera y entonces
  // estos dos chequeos no aplican.)
  const catalogRow = await prisma.integration.findUnique({ where: { key: "marketing" }, select: { visible: true } });
  const hiddenInCatalog = catalogRow?.visible === false;
  if (hiddenInCatalog) {
    const req = await requestIntegration(a.id, "marketing");
    check("oculta: el local no puede pedirla", !req.ok && req.status === 404);
  } else {
    results.push("SKIP oculta: el local no puede pedirla — la integración ya es visible en el catálogo");
  }

  // 3. Activada solo en A (sin cobro).
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });
  const mine = await listForLocal(a.id);
  check("activa en A aparece en su listado", mine.items.some((i) => i.key === "marketing" && i.status === "ACTIVE"));
  const mineB = await listForLocal(b.id);
  if (hiddenInCatalog) {
    check("B no ve la integración (oculta)", !mineB.items.some((i) => i.key === "marketing"));
  } else {
    results.push("SKIP B no ve la integración (oculta) — la integración ya es visible en el catálogo");
  }

  r = await call(a.id);
  check("A: 200", r.status === 200, `status ${r.status}`);
  check("A: 3 clientes, 2 con email (el vacío no cuenta)", r.body.customers?.total === 3 && r.body.customers?.withEmail === 2, JSON.stringify(r.body.customers));

  // 4. Aislamiento: B sigue sin integración, y al activarla ve solo lo suyo.
  r = await call(b.id);
  check("B sin integración: 409 aunque A la tenga", r.status === 409);
  await activateIntegration(b.id, "marketing", { billingStartsAt: null });
  r = await call(b.id);
  check("B: ve solo sus clientes (1, con email)", r.status === 200 && r.body.customers.total === 1 && r.body.customers.withEmail === 1, JSON.stringify(r.body.customers));
  r = await call(a.id);
  check("A no cambió por lo de B", r.body.customers.total === 3);
} finally {
  if (ids.length) await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  const left = await prisma.tenant.count({ where: { slug: { startsWith: `zz-mk-` } } });
  results.push(`limpieza: quedan ${left} locales zz-mk`);
  console.log(results.join("\n"));
  console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
  await prisma.$disconnect();
}
