import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { recordCheckoutOptIn, setConsent } from "../src/lib/marketing-consent";
import { GET as getSummary } from "../src/app/api/admin/marketing/route";
import {
  GET as getConsent,
  POST as postConsent,
} from "../src/app/api/admin/marketing/customers/[id]/consent/route";
import { POST as publicOrder } from "../src/app/api/[tenant]/orders/route";
import { GET as publicSettings } from "../src/app/api/[tenant]/settings/route";

// Etapa 2 de Blend Marketing: consentimiento. Crea dos locales temporales (zz-mk2-),
// los prueba y los borra. Se corre con: npx tsx --env-file=.env scripts/verify-marketing-etapa2.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

const hdr = (tenantId: string) => ({ "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" });
const consentUrl = (id: string) => `http://x/api/admin/marketing/customers/${id}/consent`;

async function api(
  handler: typeof getConsent | typeof postConsent,
  tenantId: string,
  customerId: string,
  body?: unknown
) {
  const res = await handler(
    new Request(consentUrl(customerId), {
      method: body ? "POST" : "GET",
      headers: hdr(tenantId),
      body: body ? JSON.stringify(body) : undefined,
    }),
    { params: { id: customerId } }
  );
  return { status: res.status, body: (await res.json()) as any };
}

const stamp = Date.now();
const ids: string[] = [];
try {
  // A tiene Marketing activa; B no.
  const a = await prisma.tenant.create({
    data: { slug: `zz-mk2-a-${stamp}`, name: "zz mk2 A", settings: { create: { storeName: "Local A" } } },
  });
  const b = await prisma.tenant.create({
    data: { slug: `zz-mk2-b-${stamp}`, name: "zz mk2 B", settings: { create: { storeName: "Local B" } } },
  });
  ids.push(a.id, b.id);
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });

  const ana = await prisma.customer.create({
    data: { tenantId: a.id, phone: "5491100000001", firstName: "Ana", email: "ana@example.com" },
  });
  const sinMail = await prisma.customer.create({
    data: { tenantId: a.id, phone: "5491100000002", firstName: "Beto", email: "" },
  });
  const deB = await prisma.customer.create({
    data: { tenantId: b.id, phone: "5491100000001", firstName: "Dani", email: "dani@example.com" },
  });

  const state = (customerId: string) =>
    prisma.marketingConsent.findUnique({ where: { customerId_channel: { customerId, channel: "EMAIL" } } });
  const events = (customerId: string) => prisma.marketingConsentEvent.count({ where: { customerId } });

  // 1. Casilla de la carta: acepta, y repetirla no llena el libro.
  await recordCheckoutOptIn({ tenantId: a.id, customerId: ana.id, orderId: "ord1" });
  let s = await state(ana.id);
  check("casilla: queda GRANTED por CHECKOUT con prueba", s?.status === "GRANTED" && s.source === "CHECKOUT" && !!s.evidence?.includes("ord1"), JSON.stringify(s?.evidence));
  await recordCheckoutOptIn({ tenantId: a.id, customerId: ana.id, orderId: "ord2" });
  check("casilla repetida no suma eventos (idempotente)", (await events(ana.id)) === 1);

  // 2. Un local sin la integración no registra nada.
  await recordCheckoutOptIn({ tenantId: b.id, customerId: deB.id, orderId: "ord3" });
  check("sin integración activa no se registra consentimiento", (await state(deB.id)) === null);

  // 3. Aislamiento: el local B no puede tocar un cliente de A (ni por la lógica ni por la API).
  const cross = await setConsent({ tenantId: b.id, customerId: ana.id, channel: "EMAIL", status: "REVOKED", source: "MANUAL", evidence: "x", actor: "zz" });
  check("otro local no puede cambiar el consentimiento de un cliente ajeno", !cross.ok && cross.status === 404);
  check("el cliente ajeno quedó como estaba", (await state(ana.id))?.status === "GRANTED");
  let r = await api(getConsent, b.id, ana.id);
  check("API: B sin integración recibe 409", r.status === 409);

  // 4. API del local A.
  r = await api(getConsent, a.id, ana.id);
  check("API GET: devuelve el estado y el historial", r.status === 200 && r.body.consents?.[0]?.status === "GRANTED" && r.body.events?.length === 1);
  r = await api(getConsent, a.id, deB.id);
  check("API GET: cliente de otro local = 404", r.status === 404);
  r = await api(postConsent, a.id, ana.id, { channel: "EMAIL", action: "revoke", note: "x" });
  check("API POST: nota demasiado corta = 400", r.status === 400);
  r = await api(postConsent, a.id, deB.id, { channel: "EMAIL", action: "revoke", note: "pidió la baja" });
  check("API POST: cliente de otro local = 404", r.status === 404);
  r = await api(postConsent, a.id, sinMail.id, { channel: "EMAIL", action: "grant", note: "lo aceptó en el local" });
  check("API POST: consentimiento por email sin email cargado = 400", r.status === 400);

  // 5. Baja manual, y después una aceptación nueva y explícita desde la carta.
  r = await api(postConsent, a.id, ana.id, { channel: "EMAIL", action: "revoke", note: "pidió la baja por WhatsApp" });
  check("baja manual: queda REVOKED con autor y nota", r.status === 200 && r.body.consents[0].status === "REVOKED" && r.body.events[0].actor === "zz-tester" && r.body.events[0].evidence === "pidió la baja por WhatsApp");
  await recordCheckoutOptIn({ tenantId: a.id, customerId: ana.id, orderId: "ord4" });
  check("tras la baja, tildar la casilla de nuevo vuelve a GRANTED", (await state(ana.id))?.status === "GRANTED");
  check("el libro tiene los 3 cambios", (await events(ana.id)) === 3);

  // 6. Resumen real.
  await api(postConsent, a.id, ana.id, { channel: "EMAIL", action: "revoke", note: "otra baja de prueba" });
  const sum = await getSummary(new Request("http://x/api/admin/marketing", { headers: hdr(a.id) }));
  const sumBody = (await sum.json()) as any;
  check("Resumen: 0 aceptaron y 1 pidió la baja", sum.status === 200 && sumBody.consent.emailGranted === 0 && sumBody.consent.emailRevoked === 1, JSON.stringify(sumBody.consent));
  const sumB = await getSummary(new Request("http://x/api/admin/marketing", { headers: hdr(b.id) }));
  check("Resumen de B: 409", sumB.status === 409);

  // 7. Checkout público: la casilla viaja con el pedido (A tiene la integración, B no).
  for (const t of [a, b]) {
    const cat = await prisma.category.create({ data: { name: "Cat", tenantId: t.id } });
    await prisma.product.create({ data: { name: "Producto", price: 1000, categoryId: cat.id, tenantId: t.id } });
  }
  const sa = (await (await publicSettings(new Request("http://x"), { params: { tenant: a.slug } })).json()) as any;
  const sb = (await (await publicSettings(new Request("http://x"), { params: { tenant: b.slug } })).json()) as any;
  check("settings públicos: A ofrece la casilla y B no", sa.marketingOptIn === true && sb.marketingOptIn === false);

  let lastOrderError = "";
  async function order(t: { id: string; slug: string }, phone: string, optIn: boolean | undefined) {
    const product = await prisma.product.findFirstOrThrow({ where: { tenantId: t.id } });
    const res = await publicOrder(
      new Request("http://x", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" },
        body: JSON.stringify({
          orderType: "PICKUP",
          customerFirstName: "Zeta",
          customerLastName: "Test",
          customerPhone: phone,
          customerEmail: `zz${phone.replace(/\D/g, "")}@example.com`,
          paymentMethod: "CASH",
          marketingOptIn: optIn,
          items: [{ productId: product.id, quantity: 1 }],
        }),
      }),
      { params: { tenant: t.slug } }
    );
    const text = await res.text();
    lastOrderError = res.status === 201 ? "" : text.slice(0, 200);
    return res.status;
  }
  const consentOf = async (tenantId: string, phone: string) => {
    const c = await prisma.customer.findFirst({ where: { tenantId, phone: phone.replace(/\D/g, "") } });
    return c ? prisma.marketingConsent.findFirst({ where: { customerId: c.id } }) : null;
  };

  const st1 = await order(a, "+54 9 11 5555-0001", true);
  check("pedido con casilla tildada: 201", st1 === 201, `status ${st1} ${lastOrderError}`);
  check("pedido con casilla tildada: consentimiento GRANTED", (await consentOf(a.id, "5491155550001"))?.status === "GRANTED");
  check("pedido sin tildar: 201", (await order(a, "+54 9 11 5555-0002", undefined)) === 201);
  check("pedido sin tildar: no se registra nada", (await consentOf(a.id, "5491155550002")) === null);
  check("pedido tildado en un local sin la integración: 201", (await order(b, "+54 9 11 5555-0003", true)) === 201);
  check("local sin la integración: no se registra nada", (await consentOf(b.id, "5491155550003")) === null);
} catch (err) {
  failed++;
  results.push("FAIL excepción: " + (err as Error).message);
} finally {
  if (ids.length) await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-mk2-" } } });
  results.push(`limpieza: quedan ${left} locales zz-mk2`);
  console.log(results.join("\n"));
  console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
  await prisma.$disconnect();
}
