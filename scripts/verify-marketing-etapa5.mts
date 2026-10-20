import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { setConsent } from "../src/lib/marketing-consent";
import { createSegment } from "../src/lib/marketing-segments";
import { cancelCampaign, createCampaign, reviewCampaign } from "../src/lib/marketing-campaigns";
import {
  applyProviderEvent,
  confirmCampaign,
  pauseCampaign,
  resumeCampaign,
  runDispatch,
  countSentToday,
} from "../src/lib/marketing-dispatch";
import { getCampaignResults } from "../src/lib/marketing-results";
import { getMarketingSummary } from "../src/lib/marketing";
import {
  registerProvider,
  unregisterProvider,
  type MarketingProvider,
  type OutboundMessage,
  type SendResult,
} from "../src/lib/marketing-provider";
import { priceCoupon } from "../src/lib/coupons";
import { POST as confirmRoute } from "../src/app/api/admin/marketing/campaigns/[id]/confirm/route";
import { POST as pauseRoute } from "../src/app/api/admin/marketing/campaigns/[id]/pause/route";
import { POST as resumeRoute } from "../src/app/api/admin/marketing/campaigns/[id]/resume/route";
import { GET as resultsRoute } from "../src/app/api/admin/marketing/campaigns/[id]/results/route";
import { GET as couponsList } from "../src/app/api/admin/coupons/route";

// Etapa 5 de Blend Marketing: núcleo de envío, cupón personal y resultados, con datos reales de la
// base y un PROVEEDOR FALSO que solo existe en esta prueba (en la aplicación no hay ninguno). Crea
// locales temporales (zz-mk5-), los prueba y los borra. Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa5.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const NOW = new Date();
const at = (days: number, minutes = 0) => new Date(NOW.getTime() + days * DAY + minutes * MIN);
const stamp = Date.now();

// --- Proveedor falso ------------------------------------------------------------------------------------------
class FakeProvider implements MarketingProvider {
  channel = "EMAIL" as const;
  calls: OutboundMessage[] = [];
  behaviors = new Map<string, ("retry" | "fatal" | "ok")[]>();
  onSend: ((m: OutboundMessage) => Promise<void>) | null = null;
  private byKey = new Map<string, string>();
  async send(m: OutboundMessage): Promise<SendResult> {
    this.calls.push(m);
    if (this.onSend) await this.onSend(m);
    const queue = this.behaviors.get(m.to.email ?? "");
    const next = queue && queue.length > 0 ? queue.shift()! : "ok";
    if (next === "retry") return { ok: false, retryable: true, errorCode: "timeout" };
    if (next === "fatal") return { ok: false, retryable: false, errorCode: "invalid_address" };
    // Como un proveedor real: la misma clave de idempotencia devuelve el mismo envío.
    let id = this.byKey.get(m.idempotencyKey);
    if (!id) {
      id = `fake-${stamp}-${this.byKey.size + 1}`;
      this.byKey.set(m.idempotencyKey, id);
    }
    return { ok: true, providerId: id };
  }
  callsTo(email: string) {
    return this.calls.filter((c) => c.to.email === email);
  }
  reset() {
    this.calls = [];
    this.behaviors.clear();
    this.onSend = null;
  }
}

const hdr = (tenantId: string) => ({ "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" });
type Handler = (req: Request, ctx: { params: { id: string } }) => Promise<Response>;
async function call(handler: Handler, tenantId: string, id = "") {
  const res = await handler(new Request("http://x/api/admin/marketing", { method: "POST", headers: hdr(tenantId) }), { params: { id } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const provider = new FakeProvider();
const ids: string[] = [];
try {
  const a = await prisma.tenant.create({
    data: { slug: `zz-mk5-a-${stamp}`, name: "zz mk5 A", settings: { create: { storeName: "Heladería A" } } },
  });
  const b = await prisma.tenant.create({
    data: { slug: `zz-mk5-b-${stamp}`, name: "zz mk5 B", settings: { create: { storeName: "Local B" } } },
  });
  ids.push(a.id, b.id);
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });
  await activateIntegration(b.id, "marketing", { billingStartsAt: null });

  // ----- Clientes de A -------------------------------------------------------------------------------------
  const people: Record<string, { id: string; phone: string; email: string }> = {};
  const defs: [string, string, string][] = [
    ["Ana", "5491100000001", "ana@example.com"],
    ["Beto", "5491100000002", "beto@example.com"],
    ["Cami", "5491100000003", "cami@example.com"],
    ["Dani", "5491100000004", "dani@example.com"],
    ["Eli", "5491100000005", "eli@example.com"],
    ["Fede", "5491100000006", "fede@example.com"],
    ["Gabi", "5491100000007", "email-roto"],
  ];
  for (const [name, phone, email] of defs) {
    const c = await prisma.customer.create({ data: { tenantId: a.id, phone, firstName: name, lastName: "Z", email } });
    people[name] = { id: c.id, phone, email };
  }
  const consent = (name: string, status: "GRANTED" | "REVOKED") =>
    setConsent({ tenantId: a.id, customerId: people[name].id, channel: "EMAIL", status, source: "MANUAL", evidence: "prueba", actor: "zz" });
  for (const n of ["Ana", "Beto", "Cami", "Dani", "Gabi"]) await consent(n, "GRANTED"); // Gabi acepta pero su email no sirve
  await consent("Fede", "REVOKED");
  // Eli nunca aceptó.
  const bobB = await prisma.customer.create({ data: { tenantId: b.id, phone: "5491100000001", firstName: "Bob", lastName: "Z", email: "bob@example.com" } });
  await setConsent({ tenantId: b.id, customerId: bobB.id, channel: "EMAIL", status: "GRANTED", source: "MANUAL", evidence: "prueba", actor: "zz" });

  const seg = await createSegment(a.id, "zz", { name: "Todos", description: null, filter: { match: "all", conditions: [] } });
  if (!seg.ok) throw new Error("no se pudo crear la audiencia");
  const segId = seg.segment.id;

  const base = {
    goal: "REACTIVATION" as const,
    channel: "EMAIL" as const,
    segmentId: segId,
    excludeSegmentIds: [] as string[],
    subject: "{nombre}, te extrañamos en {local}",
    body: "Hola {nombre}, usá {cupon} y tené {descuento} hasta el {vence}. Pedí: {enlace}",
    offerType: "PERCENT" as "PERCENT" | "FIXED" | "NONE",
    offerValue: 15 as number | null,
    offerMinPurchase: 3000 as number | null,
    offerValidDays: 7 as number | null,
    budgetCap: null as number | null,
  };
  async function mk(name: string, over: Partial<typeof base> = {}) {
    const r = await createCampaign(a.id, "zz", { ...base, name, ...over });
    if (!r.ok) throw new Error(`no se pudo crear ${name}: ${r.error}`);
    return r.campaign.id;
  }
  const status = async (id: string) => (await prisma.marketingCampaign.findUniqueOrThrow({ where: { id } })).status;
  const msgs = (campaignId: string) => prisma.marketingMessage.findMany({ where: { campaignId }, include: { recipient: true } });

  // ===== 1. Sin proveedor no se puede confirmar ni enviar ===============================================================
  const c1 = await mk("C1 reactivación");
  let r = await call(confirmRoute as Handler, a.id, c1);
  check("sin proveedor: confirmar responde 409 con el motivo", r.status === 409 && /en desarrollo \(próximamente\)/.test(r.body.error), r.body?.error);
  check("sin proveedor: la campaña sigue en borrador y no se congeló nada", (await status(c1)) === "DRAFT" && (await prisma.marketingCampaignRecipient.count({ where: { campaignId: c1 } })) === 0);
  let review = await reviewCampaign(a.id, c1, NOW);
  check("sin proveedor: la revisión dice que no se puede enviar", review?.canSend === false && review.channelConnected === false);
  const noDispatch = await runDispatch(a.id, c1, { now: NOW, ignoreQuietHours: true });
  check("sin proveedor: el envío no hace nada", noDispatch.stopped === "not_active" && noDispatch.sent === 0);

  // ===== 2. Con proveedor: confirmar congela destinatarios ===================================================================
  registerProvider(provider);
  review = await reviewCampaign(a.id, c1, NOW);
  check("con proveedor: la revisión habilita el envío", review?.canSend === true && review.channelConnected && review.sendBlockedReason === "", review?.sendBlockedReason);
  check("revisión: 7 clientes, 4 pueden recibirla", review?.audience?.matched === 7 && review.audience.eligible === 4, JSON.stringify(review?.audience?.reasons));

  r = await call(confirmRoute as Handler, b.id, c1);
  check("otro local no puede confirmar una campaña ajena (404)", r.status === 404);

  const conf = await confirmCampaign(a.id, "zz", c1, NOW);
  check("confirmar: congela 7 destinatarios, 4 elegibles", conf.ok && conf.data.recipients === 7 && conf.data.eligible === 4, JSON.stringify(conf));
  const rec = await prisma.marketingCampaignRecipient.findMany({ where: { campaignId: c1 } });
  const reasonOf = (name: string) => rec.find((x) => x.customerId === people[name].id)?.exclusionReason ?? null;
  check("destinatarios: el motivo de cada exclusión queda registrado", reasonOf("Eli") === "no_consent" && reasonOf("Fede") === "revoked" && reasonOf("Gabi") === "invalid_email" && reasonOf("Ana") === null);
  const ana = rec.find((x) => x.customerId === people.Ana.id);
  check("destinatarios: queda la foto del consentimiento (aceptó, manual)", ana?.consentStatus === "GRANTED" && ana.consentSource === "MANUAL" && !!ana.consentChangedAt);
  check("destinatarios: Eli no tiene consentimiento en la foto", rec.find((x) => x.customerId === people.Eli.id)?.consentStatus === null);
  const afterConfirm = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: c1 } });
  check("confirmar: queda programada y con fecha de congelado", afterConfirm.status === "SCHEDULED" && !!afterConfirm.frozenAt);
  const again = await confirmCampaign(a.id, "zz", c1, NOW);
  check("confirmar dos veces: la segunda es 409 y no duplica destinatarios", !again.ok && again.status === 409 && (await prisma.marketingCampaignRecipient.count({ where: { campaignId: c1 } })) === 7);

  // ===== 3. Una baja DESPUÉS de confirmar impide el envío =====================================================================
  await consent("Dani", "REVOKED");
  provider.reset();
  const run1 = await runDispatch(a.id, c1, { now: NOW, ignoreQuietHours: true });
  check("envío: salen 3 y la baja posterior a la confirmación se saltea (Dani)", run1.sent === 3 && run1.skipped === 1 && run1.finished, JSON.stringify(run1));
  check("envío: el proveedor nunca recibió a Dani, Eli, Fede ni Gabi", ["dani@example.com", "eli@example.com", "fede@example.com", "email-roto"].every((e) => provider.callsTo(e).length === 0));
  const m1 = await msgs(c1);
  check("envío: Dani queda SKIPPED por baja", m1.find((m) => m.recipient.customerId === people.Dani.id)?.skipReason === "revoked");
  check("envío: la campaña terminó (finalizada con fecha)", (await status(c1)) === "FINISHED" && !!(await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: c1 } })).finishedAt);
  check("envío: a Dani no se le emitió cupón", (await prisma.marketingCampaignRecipient.findFirstOrThrow({ where: { campaignId: c1, customerId: people.Dani.id } })).couponId === null);

  // ===== 4. Cupones personales ===========================================================================================================
  const coupons1 = await prisma.coupon.findMany({ where: { campaignId: c1 } });
  check("cupones: uno por cada cliente que recibió el mensaje (3), todos distintos", coupons1.length === 3 && new Set(coupons1.map((c) => c.code)).size === 3);
  const couponOf = (name: string) => coupons1.find((c) => c.lockedPhone === people[name].phone)!;
  check("cupón: es personal (teléfono del cliente), con 15%, compra mínima y vencimiento de 7 días", (() => {
    const c = couponOf("Ana");
    return !!c && c.discountType === "PERCENT" && c.discountValue === 15 && c.minPurchase === 3000 && !!c.expiresAt && Math.abs(c.expiresAt.getTime() - at(7).getTime()) < 5 * MIN && c.active;
  })());
  const anaMsg = provider.callsTo("ana@example.com")[0];
  check("mensaje de Ana: lleva su nombre, SU código, el 15% y el link con el id de la campaña", !!anaMsg && anaMsg.body.includes("Hola Ana") && anaMsg.body.includes(couponOf("Ana").code) && anaMsg.body.includes("15%") && anaMsg.body.includes(`?c=${c1}`) && anaMsg.subject === "Ana, te extrañamos en Heladería A", anaMsg?.body);
  check("mensaje de Ana: no trae el código de otro cliente", !anaMsg.body.includes(couponOf("Beto").code) && !anaMsg.body.includes(couponOf("Cami").code));
  check("mensaje: no quedan variables sin reemplazar", provider.calls.every((c) => !/\{[a-z]+\}/.test(c.body + (c.subject ?? ""))));

  const items = 5000;
  let pc = await priceCoupon(couponOf("Ana").code, people.Beto.phone, items, a.id);
  check("el cupón de Ana no lo puede usar otro teléfono", !pc.ok && /personal/.test(pc.error), !pc.ok ? pc.error : "");
  pc = await priceCoupon(couponOf("Ana").code, people.Ana.phone, 2000, a.id);
  check("compra mínima: con $2.000 no alcanza (pide $3.000)", !pc.ok && /3\.000/.test(pc.error), !pc.ok ? pc.error : "");
  pc = await priceCoupon(couponOf("Ana").code, people.Ana.phone, items, a.id);
  check("Ana con $5.000 y su cupón: 15% = $750", pc.ok && pc.discountAmount === 750, pc.ok ? String(pc.discountAmount) : pc.error);

  const normal = await prisma.coupon.create({ data: { tenantId: a.id, code: "HOLA10", discountType: "PERCENT", discountValue: 10 } });
  pc = await priceCoupon("HOLA10", "5491199999999", items, a.id);
  check("un cupón común del local sigue funcionando igual (cualquier teléfono, sin mínimo)", pc.ok && pc.discountAmount === 500, pc.ok ? String(pc.discountAmount) : pc.error);
  const list = await (couponsList as unknown as (r: Request) => Promise<Response>)(new Request("http://x", { headers: hdr(a.id) }));
  const listBody = (await list.json()) as { code: string }[];
  check("la lista de Cupones del panel no muestra los cupones personales de campaña", listBody.length === 1 && listBody[0].code === "HOLA10" && normal.id !== "");

  // ===== 5. Resultados: solo cuentan los pedidos ENTREGADOS ===================================================================================
  let orderNumber = 0;
  async function order(customer: string, orderStatus: "DELIVERED" | "PENDING" | "CANCELLED", total: number, couponId: string, discount: number) {
    orderNumber++;
    const o = await prisma.order.create({
      data: {
        tenantId: a.id, customerId: people[customer].id, number: orderNumber, numberPeriod: "2026-10", orderType: "PICKUP",
        customerFirstName: customer, customerLastName: "Z", customerPhone: people[customer].phone, total, status: orderStatus,
        deliveredAt: orderStatus === "DELIVERED" ? NOW : null,
      },
    });
    await prisma.couponRedemption.create({ data: { couponId, customerPhone: people[customer].phone, orderId: o.id, discountAmount: discount } });
    return o;
  }
  const anaOrder = await order("Ana", "DELIVERED", 4250, couponOf("Ana").id, 750);
  await order("Cami", "PENDING", 6000, couponOf("Cami").id, 900);
  await order("Beto", "CANCELLED", 5000, couponOf("Beto").id, 750);
  pc = await priceCoupon(couponOf("Ana").code, people.Ana.phone, items, a.id);
  check("un cupón ya canjeado no se puede volver a usar", !pc.ok && /Ya usaste/.test(pc.error), !pc.ok ? pc.error : "");

  let res = await getCampaignResults(a.id, c1);
  check("resultados: 7 destinatarios, 4 elegibles, 3 excluidos con motivo", res?.recipients.total === 7 && res.recipients.eligible === 4 && res.recipients.excluded === 3 && res.recipients.reasons.no_consent === 1 && res.recipients.reasons.revoked === 1 && res.recipients.reasons.invalid_email === 1, JSON.stringify(res?.recipients));
  check("resultados: enviados 3, entregados 0 (enviar no es entregar), salteados 1 por baja", res?.messages.sent === 3 && res.messages.delivered === 0 && res.messages.skipped === 1 && res.messages.skippedReasons.revoked === 1, JSON.stringify(res?.messages));
  check("resultados: 3 cupones emitidos, 2 canjeados (el del pedido cancelado no cuenta)", res?.coupons.issued === 3 && res.coupons.redeemed === 2, JSON.stringify(res?.coupons));
  check("resultados: 1 pedido completado y 1 en curso", res?.orders.completed === 1 && res.orders.inProgress === 1, JSON.stringify(res?.orders));
  check("resultados: ingresos atribuidos $4.250 y descuento $750 (solo del entregado)", res?.revenue.attributed === 4250 && res.revenue.discountGiven === 750, JSON.stringify(res?.revenue));
  const summary = await getMarketingSummary(a.id);
  check("resumen del local: mismos números (3 enviados, 1 pedido, $4.250)", summary.results.sent === 3 && summary.results.orders === 1 && summary.results.revenue === 4250, JSON.stringify(summary.results));

  // Si el pedido entregado se cancela después, deja de ser conversión (la ruta real también libera el canje).
  await prisma.order.update({ where: { id: anaOrder.id }, data: { status: "CANCELLED" } });
  await prisma.couponRedemption.deleteMany({ where: { orderId: anaOrder.id } });
  res = await getCampaignResults(a.id, c1);
  check("pedido cancelado después de entregado: ya no es conversión ni ingreso", res?.orders.completed === 0 && res.revenue.attributed === 0, JSON.stringify(res?.revenue));
  r = await call(resultsRoute as Handler, b.id, c1);
  check("otro local no ve los resultados de una campaña ajena (404)", r.status === 404);
  r = await call(resultsRoute as Handler, a.id, c1);
  check("la ruta de resultados no expone teléfonos ni emails", r.status === 200 && !JSON.stringify(r.body).match(/@example|54911/));

  // ===== 6. Eventos del proveedor ===========================================================================================================
  const anaProviderId = (await msgs(c1)).find((m) => m.recipient.customerId === people.Ana.id)!.providerId!;
  const camiProviderId = (await msgs(c1)).find((m) => m.recipient.customerId === people.Cami.id)!.providerId!;
  let ev = await applyProviderEvent({ providerId: anaProviderId, event: "DELIVERED" });
  check("evento entregado: sube de enviado a entregado", ev.matched && ev.changed);
  ev = await applyProviderEvent({ providerId: anaProviderId, event: "DELIVERED" });
  check("evento entregado repetido: no cambia nada (idempotente)", ev.matched && !ev.changed);
  ev = await applyProviderEvent({ providerId: anaProviderId, event: "FAILED" });
  check("un rebote tardío no pisa un 'entregado' (fuera de orden)", ev.matched && !ev.changed && (await prisma.marketingMessage.findFirstOrThrow({ where: { providerId: anaProviderId } })).status === "DELIVERED");
  ev = await applyProviderEvent({ providerId: camiProviderId, event: "FAILED", errorCode: "bounced" });
  check("un rebote sobre un enviado lo marca fallido", ev.changed && (await prisma.marketingMessage.findFirstOrThrow({ where: { providerId: camiProviderId } })).status === "FAILED");
  ev = await applyProviderEvent({ providerId: camiProviderId, event: "DELIVERED" });
  check("'entregado' después de un rebote no lo revive", !ev.changed);
  ev = await applyProviderEvent({ providerId: "no-existe", event: "DELIVERED" });
  check("evento de un mensaje desconocido: se ignora", !ev.matched);
  res = await getCampaignResults(a.id, c1);
  check("resultados con eventos: enviados 2, entregados 1, fallidos 1", res?.messages.sent === 2 && res.messages.delivered === 1 && res.messages.failed === 1, JSON.stringify(res?.messages));

  // ===== 7. Frecuencia entre campañas ===========================================================================================================
  // Presupuesto para los 3 cupones: lo que se prueba acá son los reintentos, no el tope (eso va en C5). Con un
  // tope más justo el resultado dependería de a quién le toca primero.
  const c2 = await mk("C2 reintentos", { offerType: "FIXED", offerValue: 2000, offerMinPurchase: null, offerValidDays: 5, budgetCap: 6000 });
  const soon = await reviewCampaign(a.id, c2, NOW);
  check("frecuencia: Ana y Beto recibieron una campaña hace poco y quedan afuera; Cami (rebotó) puede", soon?.audience?.eligible === 1 && soon.audience.reasons.recent_campaign === 2, JSON.stringify(soon?.audience?.reasons));
  const later = at(8);
  const afterWindow = await reviewCampaign(a.id, c2, later);
  check("frecuencia: pasados 8 días vuelven a ser elegibles (3)", afterWindow?.audience?.eligible === 3, JSON.stringify(afterWindow?.audience?.reasons));

  // ===== 8. Reintentos sin duplicar ===============================================================================================================
  const confirm2 = await confirmCampaign(a.id, "zz", c2, later);
  check("C2: confirmada con 3 elegibles", confirm2.ok && confirm2.data.eligible === 3, JSON.stringify(confirm2));
  provider.reset();
  provider.behaviors.set("ana@example.com", ["retry"]); // falla una vez y después anda
  provider.behaviors.set("beto@example.com", ["fatal"]); // falla para siempre
  const r1 = await runDispatch(a.id, c2, { now: later, ignoreQuietHours: true });
  check("corrida 1: sale Cami, Beto falla definitivo y Ana queda para reintento", r1.sent === 1 && r1.failed === 1 && r1.retrying === 1 && !r1.finished, JSON.stringify(r1));
  check("la campaña sigue enviando mientras haya un reintento pendiente", (await status(c2)) === "SENDING");
  const r2 = await runDispatch(a.id, c2, { now: at(8, 1), ignoreQuietHours: true });
  check("corrida 2 antes de tiempo: no reintenta todavía (espera de 2 minutos)", r2.sent === 0 && provider.callsTo("ana@example.com").length === 1, JSON.stringify(r2));
  const r3 = await runDispatch(a.id, c2, { now: at(8, 3), ignoreQuietHours: true });
  check("corrida 3: el reintento sale y la campaña termina", r3.sent === 1 && r3.finished && (await status(c2)) === "FINISHED", JSON.stringify(r3));
  const anaCalls = provider.callsTo("ana@example.com");
  check("Ana: 2 intentos al proveedor con LA MISMA clave de idempotencia", anaCalls.length === 2 && anaCalls[0].idempotencyKey === anaCalls[1].idempotencyKey);
  const m2 = await msgs(c2);
  check("un solo mensaje por destinatario (3), sin duplicados por los reintentos", m2.length === 3 && new Set(m2.map((m) => m.recipientId)).size === 3);
  const coupons2 = await prisma.coupon.findMany({ where: { campaignId: c2 } });
  check("un solo cupón por destinatario aunque se reintente (3), sin repetir códigos", coupons2.length === 3 && new Set(coupons2.map((c) => c.code)).size === 3);
  check("el cupón del mensaje que falló definitivo (Beto) queda desactivado", coupons2.find((c) => c.lockedPhone === people.Beto.phone)?.active === false && coupons2.filter((c) => c.active).length === 2);
  const betoMsg = m2.find((m) => m.recipient.customerId === people.Beto.id)!;
  check("Beto: fallido con el código de error del proveedor, sin más intentos", betoMsg.status === "FAILED" && betoMsg.errorCode === "invalid_address" && betoMsg.attempts === 1);
  check("Ana: enviada tras 2 intentos", m2.find((m) => m.recipient.customerId === people.Ana.id)?.status === "SENT" && m2.find((m) => m.recipient.customerId === people.Ana.id)?.attempts === 2);
  const idem = await runDispatch(a.id, c2, { now: at(8, 10), ignoreQuietHours: true });
  check("correr de nuevo una campaña terminada no envía nada", idem.stopped === "not_active" && provider.calls.length === 4, `llamadas: ${provider.calls.length}`);

  // ===== 9. Pausar corta, reanudar sigue sin repetir =============================================================================================
  const c3 = await mk("C3 pausa", { offerType: "PERCENT", offerValue: 10, offerMinPurchase: null });
  const t3 = at(16);
  await confirmCampaign(a.id, "zz", c3, t3);
  provider.reset();
  let paused = false;
  provider.onSend = async () => {
    if (!paused) {
      paused = true;
      await pauseCampaign(a.id, "zz", c3); // alguien pausa en medio del envío
    }
  };
  const p1 = await runDispatch(a.id, c3, { now: t3, ignoreQuietHours: true });
  check("pausa en medio del envío: sale 1 y se corta", p1.sent === 1 && p1.stopped === "paused" && (await status(c3)) === "PAUSED", JSON.stringify(p1));
  const p2 = await runDispatch(a.id, c3, { now: t3, ignoreQuietHours: true });
  check("pausada: no sigue enviando nuevos mensajes", p2.sent === 0 && p2.stopped === "not_active" && provider.calls.length === 1);
  r = await call(resumeRoute as Handler, b.id, c3);
  check("otro local no puede reanudar una campaña ajena (404)", r.status === 404);
  const rs = await resumeCampaign(a.id, "zz", c3);
  check("reanudar: vuelve a enviando", rs.ok && (await status(c3)) === "SENDING");
  provider.onSend = null;
  const p3 = await runDispatch(a.id, c3, { now: t3, ignoreQuietHours: true });
  check("al reanudar salen los 2 que faltaban y no se repite el primero", p3.sent === 2 && p3.finished && provider.calls.length === 3 && new Set(provider.calls.map((c) => c.to.email)).size === 3, JSON.stringify(p3));
  r = await call(pauseRoute as Handler, a.id, c3);
  check("no se puede pausar una campaña ya finalizada (409)", r.status === 409);

  // ===== 10. Cancelar: lo que esperaba no sale y los cupones dejan de valer ============================================================================
  const c4 = await mk("C4 cancelación", { offerType: "PERCENT", offerValue: 10, offerMinPurchase: null });
  const t4 = at(24);
  await confirmCampaign(a.id, "zz", c4, t4);
  provider.reset();
  provider.behaviors.set("ana@example.com", ["retry"]);
  const q1 = await runDispatch(a.id, c4, { now: t4, ignoreQuietHours: true });
  check("C4: salen 2 y Ana queda esperando un reintento", q1.sent === 2 && q1.retrying === 1, JSON.stringify(q1));
  const canc = await cancelCampaign(a.id, "zz", c4, "Me equivoqué de oferta");
  check("cancelar una campaña en curso: queda cancelada con el motivo", canc.ok && canc.campaign.status === "CANCELLED" && canc.campaign.cancelReason === "Me equivoqué de oferta");
  const anaC4 = (await msgs(c4)).find((m) => m.recipient.customerId === people.Ana.id)!;
  check("lo que esperaba salir queda descartado (SKIPPED por cancelación)", anaC4.status === "SKIPPED" && anaC4.skipReason === "campaign_cancelled");
  const q2 = await runDispatch(a.id, c4, { now: at(24, 10), ignoreQuietHours: true });
  check("cancelada: no se envía nada más (Ana no recibe el reintento)", q2.sent === 0 && provider.callsTo("ana@example.com").length === 1);
  const sentCoupon = (await prisma.coupon.findMany({ where: { campaignId: c4, lockedPhone: { in: [people.Beto.phone, people.Cami.phone] } } }))[0];
  pc = await priceCoupon(sentCoupon.code, sentCoupon.lockedPhone!, 5000, a.id);
  check("los cupones de una campaña cancelada dejan de valer", !pc.ok && /ya no está disponible/.test(pc.error), !pc.ok ? pc.error : "");
  const cancelledAudit = await prisma.marketingAuditLog.findFirst({ where: { tenantId: a.id, entityId: c4, action: "campaign.status" }, orderBy: { createdAt: "desc" } });
  check("auditoría: la cancelación guarda de dónde a dónde y el motivo", (cancelledAudit?.details as { from?: string; to?: string; reason?: string })?.from === "SENDING" && (cancelledAudit?.details as { reason?: string })?.reason === "Me equivoqué de oferta");

  // ===== 11. Presupuesto =========================================================================================================================
  const c5 = await mk("C5 presupuesto", { offerType: "FIXED", offerValue: 2000, offerMinPurchase: null, budgetCap: 2000 });
  const t5 = at(32);
  await confirmCampaign(a.id, "zz", c5, t5);
  provider.reset();
  const b1 = await runDispatch(a.id, c5, { now: t5, ignoreQuietHours: true });
  const m5 = await msgs(c5);
  check("presupuesto de $2.000 con descuentos de $2.000: sale 1 y los otros 2 se descartan", b1.sent === 1 && b1.skipped === 2 && m5.filter((m) => m.skipReason === "budget").length === 2 && provider.calls.length === 1, JSON.stringify(b1));
  check("presupuesto: solo se emitió 1 cupón y la campaña termina", (await prisma.coupon.count({ where: { campaignId: c5 } })) === 1 && (await status(c5)) === "FINISHED");

  // Presupuesto en porcentaje: se corta al canjear.
  const sentCoupon5 = await prisma.coupon.findFirstOrThrow({ where: { campaignId: c5 } });
  await prisma.marketingCampaign.update({ where: { id: c5 }, data: { budgetCap: 1000 } });
  const anyOrder = await order("Gabi", "PENDING", 3000, sentCoupon5.id, 2000);
  pc = await priceCoupon(sentCoupon5.code, sentCoupon5.lockedPhone!, 5000, a.id);
  check("el descuento ya otorgado agotó el presupuesto de la campaña: otro canje se rechaza", !pc.ok, !pc.ok ? pc.error : "ok inesperado");
  await prisma.couponRedemption.deleteMany({ where: { orderId: anyOrder.id } });

  // ===== 12. Máximo de intentos ====================================================================================================================
  const c6 = await mk("C6 sin suerte", { offerType: "NONE", offerValue: null, offerValidDays: null, offerMinPurchase: null, body: "Hola {nombre}, mirá la carta: {enlace}" });
  const t6 = at(40);
  await confirmCampaign(a.id, "zz", c6, t6);
  provider.reset();
  for (const e of ["ana@example.com", "beto@example.com", "cami@example.com"]) provider.behaviors.set(e, ["retry", "retry", "retry", "retry"]);
  await runDispatch(a.id, c6, { now: t6, ignoreQuietHours: true });
  await runDispatch(a.id, c6, { now: at(40, 3), ignoreQuietHours: true });
  const last = await runDispatch(a.id, c6, { now: at(40, 10), ignoreQuietHours: true });
  const m6 = await msgs(c6);
  check("tras 3 intentos fallidos el mensaje se da por fallido (no reintenta para siempre)", m6.every((m) => m.status === "FAILED" && m.attempts === 3) && provider.calls.length === 9, `llamadas: ${provider.calls.length}`);
  check("si ningún mensaje salió, la campaña queda FALLIDA", last.finished && (await status(c6)) === "FAILED");
  check("una campaña sin oferta no emite cupones", (await prisma.coupon.count({ where: { campaignId: c6 } })) === 0);

  // ===== 13. Horario de silencio y tope diario =========================================================================================================
  const c7 = await mk("C7 horario", { offerType: "NONE", offerValue: null, offerValidDays: null, offerMinPurchase: null, body: "Hola {nombre}: {enlace}" });
  const t7 = at(48);
  await confirmCampaign(a.id, "zz", c7, t7);
  provider.reset();
  const night = new Date(Date.UTC(t7.getUTCFullYear(), t7.getUTCMonth(), t7.getUTCDate(), 2, 0)); // 23:00 en Argentina
  const q = await runDispatch(a.id, c7, { now: night });
  check("de noche (23:00 en Argentina) no se envía y la campaña sigue programada", q.stopped === "quiet_hours" && q.sent === 0 && provider.calls.length === 0 && (await status(c7)) === "SCHEDULED", JSON.stringify(q));
  const noon = new Date(Date.UTC(t7.getUTCFullYear(), t7.getUTCMonth(), t7.getUTCDate(), 15, 0)); // 12:00 en Argentina
  // El tope es de todo Blend: se fija en "lo que ya salió ese día + 1".
  const lim = await runDispatch(a.id, c7, { now: noon, dailyLimit: (await countSentToday(noon)) + 1 });
  check("tope diario (1 más de lo ya enviado): sale 1 y se corta", lim.sent === 1 && lim.stopped === "daily_limit" && provider.calls.length === 1, JSON.stringify(lim));
  const nextDay = new Date(noon.getTime() + DAY);
  const rest = await runDispatch(a.id, c7, { now: nextDay });
  check("al día siguiente salen los que faltaban, sin repetir", rest.sent === 2 && rest.finished && provider.calls.length === 3 && new Set(provider.calls.map((c) => c.to.email)).size === 3, JSON.stringify(rest));

  // ===== 14. Todo lo enviado fue solo a clientes de A ======================================================================================================
  const bEmails = (await prisma.customer.findMany({ where: { tenantId: b.id } })).map((c) => c.email);
  check("el proveedor nunca recibió un cliente de otro local", provider.calls.every((c) => !bEmails.includes(c.to.email)) && (await prisma.marketingMessage.count({ where: { tenantId: b.id } })) === 0);

  // ===== 15. Auditoría ======================================================================================================================================
  const audit = await prisma.marketingAuditLog.findMany({ where: { tenantId: a.id, action: "campaign.status" } });
  const transitions = audit.map((x) => `${(x.details as { from?: string }).from}>${(x.details as { to?: string }).to}`);
  check("auditoría: quedan registrados confirmar, empezar, pausar, reanudar, terminar y cancelar", ["DRAFT>SCHEDULED", "SCHEDULED>SENDING", "SENDING>PAUSED", "PAUSED>SENDING", "SENDING>FINISHED", "SENDING>FAILED", "SENDING>CANCELLED"].every((t) => transitions.includes(t)), transitions.join(","));
} catch (err) {
  failed++;
  results.push("FAIL excepción: " + (err as Error).stack);
} finally {
  unregisterProvider("EMAIL");
  if (ids.length) await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-mk5-" } } });
  results.push(`limpieza: quedan ${left} locales zz-mk5`);
  console.log(results.join("\n"));
  console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
  await prisma.$disconnect();
}
