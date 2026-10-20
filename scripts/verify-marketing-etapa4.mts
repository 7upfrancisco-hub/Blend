import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { setConsent } from "../src/lib/marketing-consent";
import { createSegment } from "../src/lib/marketing-segments";
import { GET as templatesList, POST as templatesCreate } from "../src/app/api/admin/marketing/templates/route";
import { PATCH as templatesPatch, DELETE as templatesDelete } from "../src/app/api/admin/marketing/templates/[id]/route";
import { POST as templatesDuplicate } from "../src/app/api/admin/marketing/templates/[id]/duplicate/route";
import { GET as campaignsList, POST as campaignsCreate } from "../src/app/api/admin/marketing/campaigns/route";
import { PATCH as campaignsPatch } from "../src/app/api/admin/marketing/campaigns/[id]/route";
import { GET as campaignsReview } from "../src/app/api/admin/marketing/campaigns/[id]/review/route";
import { POST as campaignsCancel } from "../src/app/api/admin/marketing/campaigns/[id]/cancel/route";
import { POST as campaignsDuplicate } from "../src/app/api/admin/marketing/campaigns/[id]/duplicate/route";
import { DELETE as segmentsDelete } from "../src/app/api/admin/marketing/segments/[id]/route";

// Etapa 4 de Blend Marketing: plantillas y campañas con datos reales de la base. Crea dos locales
// temporales (zz-mk4-), los prueba y los borra. Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa4.mts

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
    new Request("http://x/api/admin/marketing", {
      method: opts.body !== undefined ? "POST" : "GET",
      headers: { "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    { params: { id: opts.id ?? "" } }
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const inactive = { match: "all", conditions: [{ type: "lastOrder", when: "olderThan", days: 30 }] } as const;
const bigSpenders = { match: "all", conditions: [{ type: "totalSpent", op: "gte", value: 5000 }] } as const;

const baseCampaign = {
  name: "Volver a conquistar",
  goal: "REACTIVATION",
  channel: "EMAIL",
  segmentId: null as string | null,
  excludeSegmentIds: [] as string[],
  subject: "Te extrañamos, {nombre}",
  body: "Hola {nombre}, usá {cupon} para tener {descuento} hasta el {vence}. Pedí: {enlace}",
  offerType: "PERCENT",
  offerValue: 15,
  offerMinPurchase: null,
  offerValidDays: 7,
  budgetCap: null as number | null,
};

const stamp = Date.now();
const ids: string[] = [];
try {
  const a = await prisma.tenant.create({
    data: { slug: `zz-mk4-a-${stamp}`, name: "zz mk4 A", settings: { create: { storeName: "Heladería A" } } },
  });
  const b = await prisma.tenant.create({
    data: { slug: `zz-mk4-b-${stamp}`, name: "zz mk4 B", settings: { create: { storeName: "Local B" } } },
  });
  ids.push(a.id, b.id);
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });

  // Clientes de A: Ana (inactiva, aceptó), Beto (inactivo, sin consentimiento), Cami (reciente, aceptó).
  let n = 0;
  async function customer(tenantId: string, phone: string, name: string, daysAgo: number, total: number) {
    const c = await prisma.customer.create({ data: { tenantId, phone, firstName: name, lastName: "Z", email: `${name.toLowerCase()}@example.com` } });
    n++;
    await prisma.order.create({
      data: {
        tenantId, customerId: c.id, number: n, numberPeriod: "2026-10", orderType: "PICKUP",
        customerFirstName: name, customerLastName: "Z", customerPhone: "5491100000000", total,
        status: "DELIVERED", createdAt: ago(daysAgo), deliveredAt: ago(daysAgo),
      },
    });
    return c;
  }
  const ana = await customer(a.id, "5491100000001", "Ana", 45, 5000);
  await customer(a.id, "5491100000002", "Beto", 60, 4000);
  const cami = await customer(a.id, "5491100000003", "Cami", 1, 7000);
  await customer(b.id, "5491100000001", "Bob", 100, 3000);
  await setConsent({ tenantId: a.id, customerId: ana.id, channel: "EMAIL", status: "GRANTED", source: "MANUAL", evidence: "prueba", actor: "zz" });
  await setConsent({ tenantId: a.id, customerId: cami.id, channel: "EMAIL", status: "GRANTED", source: "MANUAL", evidence: "prueba", actor: "zz" });

  const segInactive = await createSegment(a.id, "zz", { name: "Inactivos", description: null, filter: inactive as never });
  const segBig = await createSegment(a.id, "zz", { name: "Gastaron mucho", description: null, filter: bigSpenders as never });
  if (!segInactive.ok || !segBig.ok) throw new Error("no se pudieron crear las audiencias de prueba");
  const segA = segInactive.segment.id;
  const segBigId = segBig.segment.id;
  const segB = await prisma.marketingSegment.create({ data: { tenantId: b.id, name: "De B", filter: inactive as never } });

  // ===== Plantillas ===============================================================================
  let r = await call(templatesList as Handler, b.id);
  check("sin la integración activa: 409", r.status === 409);
  const tpl = { name: "Te extrañamos", channel: "EMAIL", subject: "Hola {nombre}", body: "Hola {nombre}, usá {cupon}: {enlace}" };
  r = await call(templatesCreate as Handler, a.id, { body: tpl });
  const tplId = r.body?.id as string;
  check("plantilla: crear 201", r.status === 201 && !!tplId);
  r = await call(templatesCreate as Handler, a.id, { body: tpl });
  check("plantilla: nombre repetido 409", r.status === 409);
  r = await call(templatesCreate as Handler, a.id, { body: { ...tpl, name: "Sin asunto", subject: "" } });
  check("plantilla de email sin asunto: 400", r.status === 400 && /asunto/.test(r.body.error), r.body?.error);
  r = await call(templatesCreate as Handler, a.id, { body: { ...tpl, name: "Rara", body: "Hola {apodo}" } });
  check("plantilla con variable inexistente: 400 que la nombra", r.status === 400 && r.body.error.includes("{apodo}"), r.body?.error);
  r = await call(templatesCreate as Handler, a.id, { body: { ...tpl, name: "Mal canal", channel: "SMS" } });
  check("plantilla con canal inválido: 400", r.status === 400);
  r = await call(templatesCreate as Handler, a.id, { body: { name: "WA", channel: "WHATSAPP", subject: "ignorado", body: "Hola {nombre}" } });
  check("plantilla de WhatsApp: el asunto se descarta", r.status === 201 && r.body.subject === null);
  r = await call(templatesPatch as Handler, a.id, { id: tplId, body: { ...tpl, body: "Hola {nombre}: {enlace}" } });
  check("plantilla: editar", r.status === 200 && r.body.body === "Hola {nombre}: {enlace}");
  r = await call(templatesDuplicate as Handler, a.id, { id: tplId, body: {} });
  check("plantilla: duplicar da '(copia)'", r.status === 201 && r.body.name === "Te extrañamos (copia)", r.body?.name);
  const copyId = r.body?.id as string;
  r = await call(templatesList as Handler, b.id);
  check("B (sin la integración) sigue en 409", r.status === 409);
  await activateIntegration(b.id, "marketing", { billingStartsAt: null });
  r = await call(templatesList as Handler, b.id);
  check("B no ve las plantillas de A", r.status === 200 && r.body.length === 0);
  r = await call(templatesPatch as Handler, b.id, { id: tplId, body: tpl });
  check("B no puede editar una plantilla de A (404)", r.status === 404);
  r = await call(templatesDelete as Handler, b.id, { id: tplId, body: undefined });
  check("B no puede borrar una plantilla de A (404)", r.status === 404);
  r = await call(templatesDuplicate as Handler, b.id, { id: tplId, body: {} });
  check("B no puede duplicar una plantilla de A (404)", r.status === 404);
  r = await call(templatesDelete as Handler, a.id, { id: copyId, body: undefined });
  check("plantilla: borrar 204", r.status === 204);

  // ===== Campañas =========================================================================================
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, segmentId: segA } });
  const campId = r.body?.id as string;
  check("campaña: se crea SIEMPRE como borrador", r.status === 201 && r.body.status === "DRAFT" && r.body.segmentName === "Inactivos");
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, segmentId: segA } });
  check("campaña: nombre repetido 409", r.status === 409);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "x", goal: "REGALAR" } });
  check("campaña: objetivo inválido 400", r.status === 400);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "y", status: "SENDING" } });
  check("campaña: no se puede crear con otro estado (campo desconocido, 400)", r.status === 400);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "z", segmentId: segB.id } });
  check("campaña: audiencia de OTRO local 400", r.status === 400 && /no existe en tu local/.test(r.body.error), r.body?.error);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "w", segmentId: segA, excludeSegmentIds: [segA] } });
  check("campaña: la audiencia no puede estar también excluida 400", r.status === 400);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "v", segmentId: segA, excludeSegmentIds: [segB.id] } });
  check("campaña: exclusión de OTRO local 400", r.status === 400);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "Sin oferta", offerType: "NONE", offerValue: 20, offerValidDays: 5, offerMinPurchase: 100, body: "Hola {nombre}: {enlace}" } });
  const noOfferId = r.body?.id as string;
  check("campaña sin oferta: no arrastra valores sueltos", r.status === 201 && r.body.offerValue === null && r.body.offerValidDays === null && r.body.offerMinPurchase === null);
  r = await call(campaignsCreate as Handler, a.id, { body: { ...baseCampaign, name: "Borrador flojo", body: "", subject: null, segmentId: null, offerType: "NONE", offerValue: null, offerValidDays: null } });
  check("un borrador incompleto se puede guardar", r.status === 201);
  const incompleteId = r.body?.id as string;

  r = await call(campaignsList as Handler, a.id);
  check("listado: trae campañas, plantillas, audiencias con su cantidad y el contexto del local", r.status === 200 && r.body.campaigns.length === 3 && r.body.templates.length === 2 && r.body.segments.length === 2 && r.body.context.storeName === "Heladería A" && /\/zz-mk4-a-\d+\/menu$/.test(r.body.context.menuUrl), JSON.stringify(r.body.segments));
  check("listado: la audiencia 'Inactivos' ya dice cuántos clientes tiene hoy (2)", r.body.segments.find((s: any) => s.id === segA)?.matched === 2);

  // Edición
  r = await call(campaignsPatch as Handler, a.id, { id: campId, body: { ...baseCampaign, segmentId: segA, offerType: "FIXED", offerValue: 2000, budgetCap: 4000 } });
  check("borrador: se edita", r.status === 200 && r.body.offerType === "FIXED" && r.body.offerValue === 2000);

  // ===== Revisión ===============================================================================================
  r = await call(campaignsReview as Handler, a.id, { id: campId });
  const rv = r.body;
  const msgs = (level: string) => rv.issues.filter((i: any) => i.level === level).map((i: any) => i.message);
  check("revisión: 2 cumplen la audiencia, 1 puede recibir (Ana) y Beto queda afuera por no aceptar", r.status === 200 && rv.audience.matched === 2 && rv.audience.eligible === 1 && rv.audience.reasons.no_consent === 1, JSON.stringify(rv.audience));
  check("revisión: NO se puede enviar y dice por qué (el canal no está conectado)", rv.canSend === false && rv.channelConnected === false && /en desarrollo \(próximamente\)/.test(rv.sendBlockedReason), rv.sendBlockedReason);
  check("revisión: el canal desconectado es un error en el semáforo", msgs("error").some((m: string) => /en desarrollo \(próximamente\)/.test(m)));
  check("revisión: explica cuándo sale (ahora o programado) y el tope diario", msgs("info").some((m: string) => /programado/.test(m) && /tope diario/.test(m)));
  check("revisión: avisa que 1 de 2 clientes queda afuera", msgs("warning").some((m: string) => /1 de 2 clientes/.test(m)));
  check("revisión: no expone teléfonos ni emails", !JSON.stringify(rv).match(/@example|54911/));
  check("revisión: presupuesto con descuento fijo (alcanza para 2 cupones; peor caso $2.000)", rv.budget.couponsCovered === 2 && rv.budget.worstCase === 2000, JSON.stringify(rv.budget));
  check("revisión sin errores de contenido en una campaña completa", !msgs("error").some((m: string) => /mensaje|asunto|variable|oferta/i.test(m)), msgs("error").join(" | "));

  // Exclusión por otra audiencia (Ana también gastó $5.000 o más)
  await call(campaignsPatch as Handler, a.id, { id: campId, body: { ...baseCampaign, segmentId: segA, excludeSegmentIds: [segBigId], offerType: "FIXED", offerValue: 2000, budgetCap: 1000 } });
  r = await call(campaignsReview as Handler, a.id, { id: campId });
  check("revisión con audiencia excluida: se saca a Ana y queda 0 elegibles", r.body.audience.removedByExclusion === 1 && r.body.audience.matched === 1 && r.body.audience.eligible === 0, JSON.stringify(r.body.audience));
  check("revisión sin destinatarios elegibles: error que lo explica", r.body.issues.some((i: any) => i.level === "error" && i.area === "audience"));
  check("revisión: un presupuesto menor al descuento no cubre ningún cupón", r.body.budget.couponsCovered === 0 && r.body.budget.cap === 1000, JSON.stringify(r.body.budget));

  // Sin audiencia, contenido roto y borrador incompleto
  r = await call(campaignsReview as Handler, a.id, { id: incompleteId });
  const e2 = r.body.issues.filter((i: any) => i.level === "error").map((i: any) => i.message);
  check("borrador incompleto: la revisión marca audiencia, mensaje y asunto", r.body.audience === null && e2.some((m: string) => /audiencia/.test(m)) && e2.some((m: string) => /Escribí el mensaje/.test(m)) && e2.some((m: string) => /asunto/.test(m)), e2.join(" | "));
  await call(campaignsPatch as Handler, a.id, { id: noOfferId, body: { ...baseCampaign, name: "Sin oferta", segmentId: segA, offerType: "NONE", offerValue: null, offerValidDays: null, body: "Hola {nombre}, usá {cupon} {enlace}" } });
  r = await call(campaignsReview as Handler, a.id, { id: noOfferId });
  check("usar {cupon} sin oferta: error en la revisión", r.body.issues.some((i: any) => i.level === "error" && /no tiene una oferta/.test(i.message)));

  // Aislamiento
  r = await call(campaignsList as Handler, b.id);
  check("B no ve las campañas de A", r.status === 200 && r.body.campaigns.length === 0 && r.body.segments.length === 1);
  r = await call(campaignsReview as Handler, b.id, { id: campId });
  check("B no puede revisar una campaña de A (404)", r.status === 404);
  r = await call(campaignsPatch as Handler, b.id, { id: campId, body: { ...baseCampaign, name: "Robada" } });
  check("B no puede editar una campaña de A (404)", r.status === 404);
  r = await call(campaignsCancel as Handler, b.id, { id: campId, body: { reason: "porque sí" } });
  check("B no puede cancelar una campaña de A (404)", r.status === 404);
  r = await call(campaignsDuplicate as Handler, b.id, { id: campId, body: {} });
  check("B no puede duplicar una campaña de A (404)", r.status === 404);
  r = await call(campaignsCreate as Handler, b.id, { body: { ...baseCampaign, name: "De B", segmentId: segA } });
  check("B no puede usar una audiencia de A en su campaña (400)", r.status === 400);

  // Una audiencia en uso no se borra
  r = await call(segmentsDelete as Handler, a.id, { id: segA, body: undefined });
  check("no se borra una audiencia que usa una campaña (409)", r.status === 409 && /la usa|las usa|usa/.test(r.body.error), r.body?.error);
  r = await call(segmentsDelete as Handler, a.id, { id: segBigId, body: undefined });
  check("tampoco una audiencia usada como EXCLUSIÓN (409)", r.status === 409, r.body?.error);

  // ===== Cancelar y duplicar =======================================================================================
  r = await call(campaignsCancel as Handler, a.id, { id: campId, body: { reason: "x" } });
  check("cancelar sin motivo suficiente: 400", r.status === 400);
  r = await call(campaignsCancel as Handler, a.id, { id: campId, body: { reason: "Ya no la necesito" } });
  check("cancelar con motivo: queda CANCELADA con el motivo", r.status === 200 && r.body.status === "CANCELLED" && r.body.cancelReason === "Ya no la necesito");
  r = await call(campaignsCancel as Handler, a.id, { id: campId, body: { reason: "otra vez" } });
  check("cancelar de nuevo: 409", r.status === 409);
  r = await call(campaignsPatch as Handler, a.id, { id: campId, body: { ...baseCampaign, segmentId: segA } });
  check("una campaña cancelada no se edita (409)", r.status === 409);
  r = await call(campaignsDuplicate as Handler, a.id, { id: campId, body: {} });
  check("duplicar una cancelada: nuevo borrador '(copia)'", r.status === 201 && r.body.status === "DRAFT" && r.body.name === "Volver a conquistar (copia)" && r.body.cancelReason === null, r.body?.name);
  const dupId = r.body?.id as string;
  // La copia, el 'Sin oferta' y el incompleto siguen activos: la audiencia sigue en uso.
  r = await call(segmentsDelete as Handler, a.id, { id: segA, body: undefined });
  check("la audiencia sigue en uso por las campañas que no se cancelaron (409)", r.status === 409);
  for (const id of [dupId, noOfferId, incompleteId]) await call(campaignsCancel as Handler, a.id, { id, body: { reason: "limpieza de prueba" } });
  r = await call(segmentsDelete as Handler, a.id, { id: segA, body: undefined });
  check("con todas las campañas canceladas, la audiencia se puede borrar (204)", r.status === 204);
  r = await call(campaignsReview as Handler, a.id, { id: dupId });
  check("una campaña cuya audiencia se borró: la revisión pide elegir audiencia", r.body.issues.some((i: any) => i.level === "error" && /audiencia/.test(i.message)) && r.body.audience === null);

  // ===== Auditoría =============================================================================================
  const audit = await prisma.marketingAuditLog.findMany({ where: { tenantId: a.id }, orderBy: { createdAt: "asc" } });
  const actions = audit.map((x) => x.action);
  check("auditoría: plantillas y campañas quedan registradas con el usuario", ["template.create", "template.update", "template.duplicate", "template.delete", "campaign.create", "campaign.update", "campaign.status", "campaign.duplicate"].every((x) => actions.includes(x)) && audit.every((x) => x.actor === "zz-tester" || x.actor === "zz"), actions.join(","));
  const statusEntry = audit.find((x) => x.action === "campaign.status" && x.entityId === campId);
  const d = statusEntry?.details as { from?: string; to?: string; reason?: string } | undefined;
  check("auditoría: el cambio de estado guarda de dónde a dónde y el motivo", d?.from === "DRAFT" && d?.to === "CANCELLED" && d?.reason === "Ya no la necesito", JSON.stringify(d));
  check("auditoría: B no tiene entradas de A", (await prisma.marketingAuditLog.count({ where: { tenantId: b.id } })) === 0);
} catch (err) {
  failed++;
  results.push("FAIL excepción: " + (err as Error).stack);
} finally {
  if (ids.length) await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-mk4-" } } });
  results.push(`limpieza: quedan ${left} locales zz-mk4`);
  console.log(results.join("\n"));
  console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
  await prisma.$disconnect();
}
