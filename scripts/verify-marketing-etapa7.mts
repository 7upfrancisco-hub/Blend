import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { setConsent } from "../src/lib/marketing-consent";
import { createSegment } from "../src/lib/marketing-segments";
import { createCampaign } from "../src/lib/marketing-campaigns";
import { confirmCampaign, countSentToday, processDueCampaigns, rescheduleCampaign, runDispatch, pauseCampaign, resumeCampaign } from "../src/lib/marketing-dispatch";
import { registerProvider, unregisterProvider, type MarketingProvider, type OutboundMessage } from "../src/lib/marketing-provider";
import { arDayAt, isQuietHour } from "../src/lib/marketing-policy";
import { POST as confirmRoute } from "../src/app/api/admin/marketing/campaigns/[id]/confirm/route";
import { POST as rescheduleRoute } from "../src/app/api/admin/marketing/campaigns/[id]/reschedule/route";
import { GET as cronRoute } from "../src/app/api/cron/marketing/route";

// Etapa 7 de Blend Marketing: envío programado para un día y corrida automática (tarea programada).
// Todo con un proveedor FALSO que solo existe en esta prueba. Crea locales temporales (zz-mk7-), los
// prueba y los borra. Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa7.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.now() + days * DAY);
// 12:00 en Argentina del día (hoy + days): dentro del horario de envío.
const noon = (days: number) => {
  const d = at(days);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15, 0));
};
const dateStr = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });

class Fake implements MarketingProvider {
  channel = "EMAIL" as const;
  calls: OutboundMessage[] = [];
  async send(m: OutboundMessage) {
    this.calls.push(m);
    return { ok: true as const, providerId: `fake-${stamp}-${this.calls.length}` };
  }
  reset() { this.calls = []; }
}
const provider = new Fake();

const hdr = (tenantId: string) => ({ "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" });
async function route(handler: any, tenantId: string, id: string, body?: unknown) {
  const res = await handler(new Request("http://x", { method: "POST", headers: hdr(tenantId), body: body === undefined ? undefined : JSON.stringify(body) }), { params: { id } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const tenantIds: string[] = [];
try {
  // ===== 1. Fechas =========================================================================================================
  const d25 = arDayAt("2026-10-25");
  check("arDayAt: el día 25 a las 08:00 de Argentina = 11:00 UTC", d25?.toISOString() === "2026-10-25T11:00:00.000Z", d25?.toISOString());
  check("arDayAt: rechaza fechas inexistentes o mal escritas", arDayAt("2026-02-31") === null && arDayAt("2026-13-01") === null && arDayAt("25/10/2026") === null && arDayAt("") === null && arDayAt("abc") === null);

  // ===== 2. Datos ==========================================================================================================
  const a = await prisma.tenant.create({ data: { slug: `zz-mk7-a-${stamp}`, name: "zz mk7 A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-mk7-b-${stamp}`, name: "zz mk7 B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });
  await activateIntegration(b.id, "marketing", { billingStartsAt: null });
  const grant = (tenantId: string, customerId: string) => setConsent({ tenantId, customerId, channel: "EMAIL", status: "GRANTED", source: "MANUAL", evidence: "prueba", actor: "zz" });
  let n = 0;
  async function customers(tenantId: string, count: number, label: string) {
    const rows = Array.from({ length: count }, (_, i) => ({ tenantId, phone: `54911${String(++n).padStart(8, "0")}`, firstName: `${label}${i}`, lastName: "Z", email: `${label.toLowerCase()}${i}-${stamp}@example.com` }));
    await prisma.customer.createMany({ data: rows });
    const created = await prisma.customer.findMany({ where: { tenantId, firstName: { startsWith: label } }, select: { id: true } });
    for (const c of created) await grant(tenantId, c.id);
  }
  await customers(a.id, 8, "Alfa");
  await customers(b.id, 2, "Beta");
  const segA = await createSegment(a.id, "zz", { name: "Todos", description: null, filter: { match: "all", conditions: [] } });
  const segB = await createSegment(b.id, "zz", { name: "Todos", description: null, filter: { match: "all", conditions: [] } });
  if (!segA.ok || !segB.ok) throw new Error("segmentos");
  const PLAIN = "Hola {nombre}, te esperamos en {local}. Pedí: {enlace}";
  const mk = async (tenantId: string, segmentId: string, name: string) => {
    const r = await createCampaign(tenantId, "zz", {
      name, goal: "REACTIVATION", channel: "EMAIL", segmentId, excludeSegmentIds: [], subject: "{nombre}, te esperamos", body: PLAIN,
      offerType: "NONE", offerValue: null, offerMinPurchase: null, offerValidDays: null, budgetCap: null,
    });
    if (!r.ok) throw new Error(`campaña ${name}: ${r.error}`);
    return r.campaign.id;
  };
  const status = async (id: string) => (await prisma.marketingCampaign.findUniqueOrThrow({ where: { id } })).status;
  registerProvider(provider);

  // ===== 3. Confirmar con fecha: validaciones ===========================================================================================
  const c1 = await mk(a.id, segA.segment.id, "C1 programada");
  const NOW = noon(0);
  const night = new Date(NOW.getTime() + 11 * 60 * 60 * 1000); // 23:00 en Argentina del mismo día
  const bads: [string, Date | null][] = [
    ["en el pasado", new Date(NOW.getTime() - 1000)],
    ["justo ahora", NOW],
    ["a más de 90 días", new Date(NOW.getTime() + 91 * DAY)],
    ["de noche (23:00)", night],
    ["inválida", new Date("nada")],
  ];
  for (const [label, when] of bads) {
    const r = await confirmCampaign(a.id, "zz", c1, NOW, { scheduledAt: when });
    check(`fecha ${label}: se rechaza (400) y la campaña sigue en borrador`, !r.ok && r.status === 400 && (await status(c1)) === "DRAFT", !r.ok ? r.error : "");
  }
  const due = arDayAt(dateStr(new Date(NOW.getTime() + 3 * DAY)))!; // dentro de 3 días a las 08:00
  const conf = await confirmCampaign(a.id, "zz", c1, NOW, { scheduledAt: due });
  const row1 = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: c1 } });
  check("confirmar con fecha válida: queda programada con su fecha y los destinatarios congelados", conf.ok && row1.status === "SCHEDULED" && row1.scheduledAt?.getTime() === due.getTime() && !!row1.frozenAt && (await prisma.marketingCampaignRecipient.count({ where: { campaignId: c1 } })) === 8, conf.ok ? JSON.stringify(conf.data) : conf.error);

  // ===== 4. No sale antes de su fecha ==============================================================================================
  provider.reset();
  const early = await runDispatch(a.id, c1, { now: new Date(due.getTime() - 60_000), ignoreQuietHours: true });
  check("un minuto antes de la fecha: no sale nada (programada para más adelante)", early.stopped === "scheduled_later" && early.sent === 0 && provider.calls.length === 0 && (await status(c1)) === "SCHEDULED", JSON.stringify(early));
  const proc0 = await processDueCampaigns({ now: new Date(due.getTime() - 60_000), ignoreQuietHours: true, tenantIds: [a.id, b.id] });
  check("la corrida automática antes de la fecha: no toma la campaña y no envía", proc0.campaigns === 0 && proc0.sent === 0 && provider.calls.length === 0, JSON.stringify(proc0));
  const procNight = await processDueCampaigns({ now: new Date(due.getTime() + 15 * 60 * 60 * 1000), tenantIds: [a.id, b.id] }); // 23:00 AR de ese día
  check("de noche la corrida automática no hace nada, aunque ya sea la fecha", procNight.stopped === "quiet_hours" && procNight.sent === 0 && provider.calls.length === 0, JSON.stringify(procNight));

  // ===== 5. La corrida automática envía lo que ya toca =================================================================================
  const dueNow = new Date(due.getTime() + 30 * 60_000); // 08:30 del día programado
  const proc1 = await processDueCampaigns({ now: dueNow, tenantIds: [a.id, b.id] });
  check("llegada la fecha, la corrida automática envía a los 8 y termina la campaña", proc1.sent === 8 && proc1.campaigns === 1 && (await status(c1)) === "FINISHED" && provider.calls.length === 8, JSON.stringify(proc1));
  const proc2 = await processDueCampaigns({ now: dueNow, tenantIds: [a.id, b.id] });
  check("una segunda corrida no repite nada (terminada)", proc2.campaigns === 0 && proc2.sent === 0 && provider.calls.length === 8);
  check("nadie recibió dos veces", new Set(provider.calls.map((c) => c.to.email)).size === 8);

  // ===== 6. Cambiar la fecha, o enviar ya ==================================================================================================
  const c2 = await mk(a.id, segA.segment.id, "C2 reprogramable");
  const conf2 = await confirmCampaign(a.id, "zz", c2, noon(10), { scheduledAt: arDayAt(dateStr(at(14)))! });
  check("C2 programada", conf2.ok);
  const newDay = arDayAt(dateStr(at(20)))!;
  const re1 = await rescheduleCampaign(a.id, "zz", c2, newDay, noon(10));
  check("cambiar la fecha de una campaña programada", re1.ok && (await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: c2 } })).scheduledAt?.getTime() === newDay.getTime());
  const audit = await prisma.marketingAuditLog.findMany({ where: { tenantId: a.id, entityId: c2, action: "campaign.reschedule" } });
  check("el cambio de fecha queda en la auditoría con la fecha anterior y la nueva", audit.length === 1 && (audit[0].details as any).to === newDay.toISOString() && !!(audit[0].details as any).from);
  const badRe = await rescheduleCampaign(a.id, "zz", c2, new Date(noon(10).getTime() - DAY), noon(10));
  check("reprogramar al pasado: 400", !badRe.ok && badRe.status === 400);
  check("otro local no puede reprogramar una campaña ajena (404)", (await rescheduleCampaign(b.id, "zz", c2, newDay, noon(10))) .ok === false && !(await rescheduleCampaign(b.id, "zz", c2, newDay, noon(10))).ok);
  const viaRoute = await route(rescheduleRoute, a.id, c2, { date: dateStr(at(25)) });
  check("por la ruta: cambiar la fecha con { date } funciona", viaRoute.status === 200 && !!viaRoute.body.scheduledAt, JSON.stringify(viaRoute));
  check("por la ruta: fecha inválida o sin cuerpo → 400", (await route(rescheduleRoute, a.id, c2, { date: "2026-02-31" })).status === 400 && (await route(rescheduleRoute, a.id, c2, {})).status === 400);
  provider.reset();
  const sendNow = await rescheduleCampaign(a.id, "zz", c2, null, noon(10));
  check("quitar la fecha (enviar ya) y la campaña sale en la próxima corrida", sendNow.ok);
  const procNow = await processDueCampaigns({ now: noon(10), tenantIds: [a.id, b.id] });
  check("…y sale completa", procNow.sent === 8 && (await status(c2)) === "FINISHED" && provider.calls.length === 8, JSON.stringify(procNow));
  check("una campaña ya terminada no se puede reprogramar (409)", (await rescheduleCampaign(a.id, "zz", c2, newDay, noon(10))).ok === false);

  // ===== 7. Confirmar por la ruta con fecha: no envía nada ahora ======================================================================================
  // Un local nuevo y limpio: la ruta confirma con la hora real, y los clientes de A/B ya figuran con envíos "recientes".
  const cT = await prisma.tenant.create({ data: { slug: `zz-mk7-c-${stamp}`, name: "zz mk7 C", settings: { create: { storeName: "Local C" } } } });
  tenantIds.push(cT.id);
  await activateIntegration(cT.id, "marketing", { billingStartsAt: null });
  await customers(cT.id, 3, "Gama");
  const segC = await createSegment(cT.id, "zz", { name: "Todos", description: null, filter: { match: "all", conditions: [] } });
  if (!segC.ok) throw new Error("segC");
  const c3 = await mk(cT.id, segC.segment.id, "C3 por la ruta");
  provider.reset();
  const conf3 = await route(confirmRoute, cT.id, c3, { date: dateStr(at(30)) });
  await new Promise((r) => setTimeout(r, 1500));
  check("confirmar por la ruta con una fecha futura: 202, programada y NO sale nada ahora", conf3.status === 202 && !!conf3.body.scheduledAt && (await status(c3)) === "SCHEDULED" && provider.calls.length === 0, JSON.stringify(conf3));
  const c3b = await mk(cT.id, segC.segment.id, "C3b fecha rota");
  check("confirmar por la ruta con una fecha inválida → 400 y sigue en borrador", (await route(confirmRoute, cT.id, c3b, { date: "2026-02-31" })).status === 400 && (await status(c3b)) === "DRAFT");

  // ===== 8. Pausadas no se tocan ====================================================================================================================
  const c4 = await mk(a.id, segA.segment.id, "C4 pausada");
  await confirmCampaign(a.id, "zz", c4, noon(40));
  provider.reset();
  await pauseCampaign(a.id, "zz", c4);
  const procPaused = await processDueCampaigns({ now: noon(40), tenantIds: [a.id, b.id] });
  check("una campaña pausada no la toma la corrida automática", procPaused.sent === 0 && provider.calls.length === 0 && (await status(c4)) === "PAUSED", JSON.stringify(procPaused));
  await resumeCampaign(a.id, "zz", c4);
  const procResumed = await processDueCampaigns({ now: noon(40), tenantIds: [a.id, b.id] });
  check("reanudada, sí", procResumed.sent === 8 && (await status(c4)) === "FINISHED", JSON.stringify(procResumed));

  // ===== 9. Orden de llegada entre locales y tope diario compartido ======================================================================================
  const c5a = await mk(a.id, segA.segment.id, "C5 local A");
  const c5b = await mk(b.id, segB.segment.id, "C5 local B");
  const day5 = noon(60);
  await confirmCampaign(a.id, "zz", c5a, day5); // A confirma primero
  await new Promise((r) => setTimeout(r, 20));
  await confirmCampaign(b.id, "zz", c5b, day5);
  provider.reset();
  const cap = (await countSentToday(day5)) + 3;
  const first = await processDueCampaigns({ now: day5, tenantIds: [a.id, b.id], dailyLimit: cap });
  check("con 3 lugares libres le toca al que confirmó primero (A) y se corta la corrida entera", first.sent === 3 && first.stopped === "daily_limit" && provider.calls.length === 3 && provider.calls.every((c) => c.fromName === "Local A"), JSON.stringify(first));
  check("B no recibió nada ese día", (await prisma.marketingMessage.count({ where: { campaignId: c5b, status: "SENT" } })) === 0);
  provider.reset();
  const second = await processDueCampaigns({ now: new Date(day5.getTime() + DAY), tenantIds: [a.id, b.id] });
  check("al día siguiente A termina lo que le faltaba (5) y recién después sale B (2)", second.sent === 7 && provider.calls.length === 7 && provider.calls.slice(0, 5).every((c) => c.fromName === "Local A") && provider.calls.slice(5).every((c) => c.fromName === "Local B") && (await status(c5a)) === "FINISHED" && (await status(c5b)) === "FINISHED", JSON.stringify(second));

  // ===== 10. Una campaña grande sigue sola en varios días (tope por defecto: 100 por día) ==================================================================================
  await customers(a.id, 142, "Extra"); // total 150 en A
  const c6 = await mk(a.id, segA.segment.id, "C6 grande");
  const day6 = noon(100);
  const conf6 = await confirmCampaign(a.id, "zz", c6, day6);
  const total6 = conf6.ok ? conf6.data.eligible : 0;
  provider.reset();
  const d1 = await processDueCampaigns({ now: day6, tenantIds: [a.id, b.id] });
  check(`campaña de ${total6}: el primer día salen EXACTAMENTE 100 y se corta`, total6 === 150 && d1.sent === 100 && d1.stopped === "daily_limit" && (await countSentToday(day6)) === 100 && (await status(c6)) === "SENDING", JSON.stringify(d1));
  const d2 = await processDueCampaigns({ now: new Date(day6.getTime() + DAY), tenantIds: [a.id, b.id] });
  check("el segundo día salen los 50 que faltaban y termina, sola, sin intervención", d2.sent === 50 && (await status(c6)) === "FINISHED" && new Set(provider.calls.map((c) => c.to.email)).size === 150, JSON.stringify(d2));

  // ===== 11. Tiempo límite de la corrida ===================================================================================================================
  const c7 = await mk(b.id, segB.segment.id, "C7 sin tiempo");
  const day7 = noon(120);
  await confirmCampaign(b.id, "zz", c7, day7);
  provider.reset();
  const noTime = await processDueCampaigns({ now: day7, tenantIds: [b.id], budgetMs: -1 });
  check("sin tiempo disponible la corrida se corta ordenadamente y no envía", noTime.stopped === "time_budget" && noTime.sent === 0 && provider.calls.length === 0, JSON.stringify(noTime));
  const withTime = await processDueCampaigns({ now: day7, tenantIds: [b.id] });
  check("y la siguiente corrida retoma y envía", withTime.sent === 2 && (await status(c7)) === "FINISHED", JSON.stringify(withTime));

  // ===== 12. La ruta de la tarea programada ==================================================================================================================
  unregisterProvider("EMAIL"); // la ruta recorre TODOS los locales: sin proveedor no puede enviar nada de verdad
  const call = async (auth?: string) => {
    const res = await cronRoute(new Request("http://x/api/cron/marketing", { headers: auth ? { authorization: auth } : {} }));
    return { status: res.status, body: await res.json() };
  };
  const savedSecret = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  check("sin CRON_SECRET configurado: 503 y no hace nada", (await call("Bearer cualquiera")).status === 503);
  process.env.CRON_SECRET = "secreto-de-prueba-largo";
  check("sin cabecera: 401", (await call()).status === 401);
  check("con un secreto equivocado (de otro largo): 401", (await call("Bearer corto")).status === 401);
  check("con un secreto equivocado (del mismo largo): 401", (await call("Bearer secreto-de-prueba-largX")).status === 401);
  check("con otro esquema (sin Bearer): 401", (await call("secreto-de-prueba-largo")).status === 401);
  const okRun = await call("Bearer secreto-de-prueba-largo");
  check("con el secreto correcto: 200 y el resultado de la corrida", okRun.status === 200 && okRun.body.ok === true && typeof okRun.body.sent === "number" && okRun.body.sent === 0, JSON.stringify(okRun.body));
  if (savedSecret) process.env.CRON_SECRET = savedSecret;
  else delete process.env.CRON_SECRET;
  if (isQuietHour(new Date())) results.push("INFO  la ruta se probó de noche (devuelve quiet_hours); correr de día para ver la corrida completa");
} catch (err) {
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).stack ?? (err as Error).message}`);
} finally {
  unregisterProvider("EMAIL");
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-mk7" } } });
  results.push(`${left === 0 ? "OK  " : "FAIL"} limpieza: quedan ${left} locales zz-mk7`);
  if (left !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
