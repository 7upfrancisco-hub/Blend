import { createHmac } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { setConsent } from "../src/lib/marketing-consent";
import { createSegment } from "../src/lib/marketing-segments";
import { createCampaign, listCampaigns } from "../src/lib/marketing-campaigns";
import { confirmCampaign, countSentToday, runDispatch } from "../src/lib/marketing-dispatch";
import { createEmailProvider, emailProviderFromEnv, renderHtmlBody } from "../src/lib/marketing-provider-email";
import { getProvider, hasProvider, registerProvider, unregisterProvider } from "../src/lib/marketing-provider";
import { signUnsubscribeToken, verifyUnsubscribeToken, unsubscribeUrl, unsubscribePostUrl } from "../src/lib/marketing-unsubscribe";
import { verifySvixSignature } from "../src/lib/svix-verify";
import { DAILY_SEND_LIMIT, isQuietHour } from "../src/lib/marketing-policy";
import { POST as bajaPost, GET as bajaGet } from "../src/app/api/baja/[token]/route";
import { POST as webhookPost } from "../src/app/api/webhooks/resend/route";
import { POST as dispatchRoute } from "../src/app/api/admin/marketing/campaigns/[id]/dispatch/route";

// Etapa 6 de Blend Marketing: mail real (Resend) con enlace de baja, avisos del proveedor y envío por
// tandas. TODO con Resend simulado: no se manda ningún mail de verdad. Crea locales temporales
// (zz-mk6-), los prueba y los borra. Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa6.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.now() + days * DAY);

// ----- Resend simulado --------------------------------------------------------------------------------------------
interface Sent { url: string; headers: Record<string, string>; body: any }
let sent: Sent[] = [];
let nextStatus: number[] = []; // respuestas forzadas, en orden
let ids = 0;
const fakeFetch = (async (url: any, init: any) => {
  const body = JSON.parse(init.body);
  sent.push({ url: String(url), headers: init.headers, body });
  const forced = nextStatus.shift();
  if (forced === 0) throw new Error("sin red");
  if (forced && forced !== 200) return new Response(JSON.stringify({ message: "error" }), { status: forced });
  return new Response(JSON.stringify({ id: `re_${stamp}_${++ids}` }), { status: 200 });
}) as typeof fetch;

const SECRET_RAW = "clave-de-prueba-del-webhook";
const WH_SECRET = "whsec_" + Buffer.from(SECRET_RAW).toString("base64");
function signedWebhook(payload: object, opts: { id?: string; ts?: number; secret?: string } = {}) {
  const body = JSON.stringify(payload);
  const id = opts.id ?? `msg_${Math.random().toString(36).slice(2)}`;
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from((opts.secret ?? WH_SECRET).replace("whsec_", ""), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return new Request("http://x/api/webhooks/resend", { method: "POST", headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` }, body });
}
const hook = async (req: Request) => {
  const res = await webhookPost(req);
  return { status: res.status, body: await res.json() };
};

const tenantIds: string[] = [];
try {
  // ===== 1. Enlace de baja: firma ==========================================================================================
  const token = signUnsubscribeToken("msg123");
  check("el enlace de baja verifica y devuelve el id del mensaje", verifyUnsubscribeToken(token) === "msg123");
  check("un enlace con la firma alterada no sirve", verifyUnsubscribeToken(token.slice(0, -2) + "xx") === null);
  check("un enlace con OTRO mensaje y la firma de este no sirve", verifyUnsubscribeToken("msg999." + token.split(".")[1]) === null);
  check("basura, vacío y sin firma no sirven", verifyUnsubscribeToken("") === null && verifyUnsubscribeToken("abc") === null && verifyUnsubscribeToken(".") === null && verifyUnsubscribeToken("a.") === null);
  check("las dos direcciones de baja (pantalla y un clic) llevan la misma firma", unsubscribeUrl("m1").split("/baja/")[1] === unsubscribePostUrl("m1").split("/api/baja/")[1]);

  // ===== 2. Firma de los avisos de Resend ===============================================================================
  const raw = JSON.stringify({ type: "email.delivered" });
  const sigFor = (id: string, ts: number, body: string) => "v1," + createHmac("sha256", Buffer.from(WH_SECRET.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  const nowS = Math.floor(Date.now() / 1000);
  const v = (over: Partial<Parameters<typeof verifySvixSignature>[0]> = {}) =>
    verifySvixSignature({ secret: WH_SECRET, id: "i1", timestamp: String(nowS), signature: sigFor("i1", nowS, raw), body: raw, ...over });
  check("aviso con firma correcta: válido", v());
  check("cuerpo alterado: inválido", !v({ body: raw + " " }));
  check("clave distinta: inválido", !v({ secret: "whsec_" + Buffer.from("otra").toString("base64") }));
  check("sin cabeceras: inválido", !v({ id: null }) && !v({ timestamp: null }) && !v({ signature: null }));
  check("aviso viejo (6 min): inválido (evita repetirlo)", !v({ timestamp: String(nowS - 360), signature: sigFor("i1", nowS - 360, raw) }));
  check("varias firmas en la cabecera: alcanza con que una sea la buena", v({ signature: "v1,AAAA " + sigFor("i1", nowS, raw) }));

  // ===== 3. El proveedor de email (Resend) =================================================================================
  const provider = createEmailProvider({ apiKey: "re_test", from: "promos@blend.test", replyTo: "hola@blend.test", fetchImpl: fakeFetch });
  const msg = {
    to: { email: "ana@example.com", phone: "5491100000001" },
    subject: "Ana, te extrañamos",
    body: 'Hola Ana <b>usá</b> ABC123. Pedí: https://blend.test/rowlys/menu?c=1.\nSaludos & gracias',
    idempotencyKey: "key-1",
    fromName: 'Heladería "Zeta" <script>',
    unsubscribeUrl: "https://blend.test/baja/m1.sig",
    unsubscribePostUrl: "https://blend.test/api/baja/m1.sig",
  };
  sent = [];
  const r = await provider.send(msg);
  const s0 = sent[0];
  check("envía a la API de Resend con la clave y la clave de idempotencia del mensaje", r.ok && s0.url === "https://api.resend.com/emails" && s0.headers.Authorization === "Bearer re_test" && s0.headers["Idempotency-Key"] === "key-1");
  check("devuelve el id del proveedor para seguir su entrega", r.ok && r.providerId.startsWith("re_"));
  check("remitente: «<Local> vía Blend» con el dominio de Blend (y sin caracteres que rompan la cabecera)", s0.body.from === "Heladería Zeta script vía Blend <promos@blend.test>" && s0.body.to[0] === "ana@example.com" && s0.body.reply_to === "hola@blend.test", s0.body.from);
  check("lleva las cabeceras List-Unsubscribe y de baja con un clic (RFC 8058)", s0.body.headers["List-Unsubscribe"] === "<https://blend.test/api/baja/m1.sig>" && s0.body.headers["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click");
  check("el HTML escapa lo que escribió el local (no se puede inyectar HTML) y respeta los saltos de línea", !s0.body.html.includes("<b>") && s0.body.html.includes("&lt;b&gt;usá&lt;/b&gt;") && s0.body.html.includes("<br>") && s0.body.html.includes("&amp; gracias"));
  check("el link del mensaje es clicable y sin el punto final", s0.body.html.includes('<a href="https://blend.test/rowlys/menu?c=1" ') && s0.body.html.includes("</a>."));
  check("el pie lleva el enlace de baja y a qué local pertenece (HTML y texto)", s0.body.html.includes('href="https://blend.test/baja/m1.sig"') && s0.body.html.includes("promociones de Heladería Zeta script") && s0.body.text.includes("https://blend.test/baja/m1.sig"));
  check("renderHtmlBody no deja pasar etiquetas", !renderHtmlBody("<img src=x onerror=alert(1)>").includes("<img"));
  check("sin mail: falla definitivo y no llama a Resend", (sent = [], (await provider.send({ ...msg, to: { email: null, phone: "1" } })).ok === false) && sent.length === 0);
  const codes: [number, boolean, string][] = [[429, true, "rate_limited"], [500, true, "provider_500"], [503, true, "provider_503"], [422, false, "rejected_422"], [400, false, "rejected_400"], [401, false, "provider_config"], [403, false, "provider_config"]];
  let mapped = true;
  for (const [status, retry, code] of codes) {
    nextStatus = [status];
    const x = await provider.send(msg);
    if (x.ok || x.retryable !== retry || x.errorCode !== code) mapped = false;
  }
  check("429 y 5xx se reintentan; 4xx y problemas de configuración fallan definitivo, con su código", mapped);
  nextStatus = [0];
  const net = await provider.send(msg);
  check("sin red: se reintenta", !net.ok && net.retryable && net.errorCode === "network");

  // ===== 4. El proveedor sale del entorno (y sin entorno no hay) ==========================================================
  const saved = { k: process.env.RESEND_API_KEY, f: process.env.MARKETING_FROM };
  delete process.env.RESEND_API_KEY;
  delete process.env.MARKETING_FROM;
  check("sin RESEND_API_KEY ni MARKETING_FROM: no hay proveedor de email", emailProviderFromEnv() === null && !hasProvider("EMAIL") && getProvider("EMAIL") === null);
  process.env.RESEND_API_KEY = "re_x";
  check("con la clave pero sin remitente: tampoco (no se envía desde una dirección sin verificar)", !hasProvider("EMAIL"));
  process.env.MARKETING_FROM = "promos@blend.test";
  check("con clave y remitente: hay proveedor de email", hasProvider("EMAIL") && getProvider("EMAIL")?.channel === "EMAIL");
  check("WhatsApp nunca tiene proveedor", !hasProvider("WHATSAPP"));
  delete process.env.RESEND_API_KEY;
  delete process.env.MARKETING_FROM;
  if (saved.k) process.env.RESEND_API_KEY = saved.k;
  if (saved.f) process.env.MARKETING_FROM = saved.f;

  // ===== 5. Campaña completa con el proveedor de email ====================================================================
  const a = await prisma.tenant.create({ data: { slug: `zz-mk6-a-${stamp}`, name: "zz mk6 A", settings: { create: { storeName: "Heladería A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-mk6-b-${stamp}`, name: "zz mk6 B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  await activateIntegration(a.id, "marketing", { billingStartsAt: null });
  await activateIntegration(b.id, "marketing", { billingStartsAt: null });
  const mkCustomer = (tenantId: string, name: string, n: number) =>
    prisma.customer.create({ data: { tenantId, phone: `54911000${String(n).padStart(5, "0")}`, firstName: name, lastName: "Z", email: `${name.toLowerCase()}${n}@example.com` } });
  const people: Record<string, { id: string; phone: string; email: string }> = {};
  let n = 0;
  for (const name of ["Ana", "Beto", "Cami", "Dani"]) {
    const c = await mkCustomer(a.id, name, ++n);
    people[name] = { id: c.id, phone: c.phone, email: c.email! };
  }
  const grant = (tenantId: string, customerId: string) => setConsent({ tenantId, customerId, channel: "EMAIL", status: "GRANTED", source: "MANUAL", evidence: "prueba", actor: "zz" });
  for (const nm of ["Ana", "Beto", "Cami"]) await grant(a.id, people[nm].id); // Dani no aceptó
  const bob = await mkCustomer(b.id, "Bob", 90);
  await grant(b.id, bob.id);

  const seg = await createSegment(a.id, "zz", { name: "Todos", description: null, filter: { match: "all", conditions: [] } });
  if (!seg.ok) throw new Error("segmento");
  const base = {
    goal: "REACTIVATION" as const, channel: "EMAIL" as const, segmentId: seg.segment.id, excludeSegmentIds: [] as string[],
    subject: "{nombre}, te extrañamos en {local}", body: "Hola {nombre}, usá {cupon} y tené {descuento} hasta el {vence}. Pedí: {enlace}",
    offerType: "PERCENT" as const, offerValue: 15, offerMinPurchase: null, offerValidDays: 7, budgetCap: null,
  };
  // Mensaje sin variables de oferta, para las campañas sin cupón.
  const PLAIN = "Hola {nombre}, te esperamos en {local}. Pedí: {enlace}";
  const c1r = await createCampaign(a.id, "zz", { ...base, name: "C1 mail real" });
  if (!c1r.ok) throw new Error("campaña");
  const c1 = c1r.campaign.id;

  check("sin proveedor la lista de campañas dice que el email NO está conectado", (await listCampaigns(a.id)).channels.EMAIL === false);
  registerProvider(provider);
  check("con proveedor la lista de campañas dice que el email SÍ está conectado", (await listCampaigns(a.id)).channels.EMAIL === true);

  const conf = await confirmCampaign(a.id, "zz", c1, new Date());
  check("confirmar: 4 clientes, 3 elegibles (Dani no aceptó)", conf.ok && conf.data.recipients === 4 && conf.data.eligible === 3, JSON.stringify(conf));
  sent = [];
  nextStatus = [];
  const run = await runDispatch(a.id, c1, { ignoreQuietHours: true });
  check("envío: salen 3 mails a Resend", run.sent === 3 && sent.length === 3 && run.finished, JSON.stringify(run));
  check("a Dani (sin consentimiento) no le sale nada", !sent.some((x) => x.body.to[0] === people.Dani.email));
  const m1 = await prisma.marketingMessage.findMany({ where: { campaignId: c1 }, include: { recipient: true } });
  check("cada mensaje guarda el id que devolvió Resend", m1.filter((m) => m.status === "SENT").length === 3 && m1.every((m) => m.status !== "SENT" || /^re_/.test(m.providerId ?? "")));
  const anaMsg = m1.find((m) => m.recipient.customerId === people.Ana.id)!;
  const anaMail = sent.find((x) => x.body.to[0] === people.Ana.email)!;
  const unsubUrls = sent.map((x) => /href="([^"]*\/baja\/[^"]+)"/.exec(x.body.html)?.[1]);
  check("TODOS los mails llevan su enlace de baja, y es distinto en cada uno", unsubUrls.every(Boolean) && new Set(unsubUrls).size === 3);
  check("el enlace de baja de Ana es el de SU mensaje y la firma es válida", anaMail.body.html.includes(unsubscribeUrl(anaMsg.id)) && verifyUnsubscribeToken(decodeURIComponent(unsubscribeUrl(anaMsg.id).split("/baja/")[1])) === anaMsg.id);
  check("la clave de idempotencia es el id del mensaje", anaMail.headers["Idempotency-Key"] === anaMsg.id);
  check("el mail de Ana lleva su nombre, su cupón y el remitente del local", anaMail.body.subject.startsWith("Ana, te extrañamos en Heladería A") && /usá [A-Z0-9]{8} /.test(anaMail.body.text) && anaMail.body.from === "Heladería A vía Blend <promos@blend.test>");

  // ===== 6. Darse de baja ====================================================================================================
  const tokenOf = (id: string) => signUnsubscribeToken(id);
  const consentOf = (customerId: string) => prisma.marketingConsent.findUnique({ where: { customerId_channel: { customerId, channel: "EMAIL" } } });
  const events = (customerId: string) => prisma.marketingConsentEvent.findMany({ where: { customerId }, orderBy: { createdAt: "asc" } });

  const getRes = await bajaGet(new Request(`http://x/api/baja/${tokenOf(anaMsg.id)}`), { params: { token: tokenOf(anaMsg.id) } });
  check("abrir el enlace (GET) NO da de baja a nadie: manda a la pantalla de confirmación", getRes.status === 302 && getRes.headers.get("location")!.includes(`/baja/${tokenOf(anaMsg.id)}`) && (await consentOf(people.Ana.id))?.status === "GRANTED");

  const post = async (t: string) => {
    const res = await bajaPost(new Request("http://x/api/baja/t", { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } }), { params: { token: t } });
    return { status: res.status, body: await res.json() };
  };
  const bye = await post(tokenOf(anaMsg.id));
  const anaConsent = await consentOf(people.Ana.id);
  check("el POST de baja (también el de un clic del programa de correo) deja a Ana sin consentimiento", bye.status === 200 && bye.body.changed === true && anaConsent?.status === "REVOKED" && anaConsent.source === "UNSUBSCRIBE");
  const anaEvents = await events(people.Ana.id);
  check("queda en el libro con su origen, la prueba y sin autor (lo hizo el propio cliente)", anaEvents.length === 2 && anaEvents[1].status === "REVOKED" && anaEvents[1].source === "UNSUBSCRIBE" && anaEvents[1].actor === null && /C1 mail real/.test(anaEvents[1].evidence ?? ""));
  const again = await post(tokenOf(anaMsg.id));
  check("repetir la baja no cambia nada ni llena el libro (idempotente)", again.status === 200 && again.body.changed === false && (await events(people.Ana.id)).length === 2);
  check("la baja de Ana no toca a los demás", (await consentOf(people.Beto.id))?.status === "GRANTED" && (await consentOf(people.Cami.id))?.status === "GRANTED" && (await consentOf(bob.id))?.status === "GRANTED");
  const bad1 = await post("basura");
  const bad2 = await post(tokenOf(anaMsg.id).slice(0, -3) + "xyz");
  check("un enlace inválido o alterado: 400 y no toca nada", bad1.status === 400 && bad2.status === 400 && (await consentOf(people.Beto.id))?.status === "GRANTED");
  const ghost = await post(signUnsubscribeToken("mensaje-que-no-existe"));
  check("un enlace bien firmado pero de un mensaje que no existe: 404", ghost.status === 404);
  // Otra campaña a futuro: Ana ya no recibe, aunque su casilla siga en la foto vieja.
  const c2r = await createCampaign(a.id, "zz", { ...base, name: "C2 después de la baja", offerType: "NONE", offerValue: null, offerValidDays: null, body: PLAIN });
  if (!c2r.ok) throw new Error("c2");
  const later = at(8); // pasado el período de descanso entre campañas
  const conf2 = await confirmCampaign(a.id, "zz", c2r.campaign.id, later);
  sent = [];
  await runDispatch(a.id, c2r.campaign.id, { now: later, ignoreQuietHours: true });
  check("campaña siguiente: Ana ya no está entre los elegibles ni recibe nada", conf2.ok && conf2.data.eligible === 2 && !sent.some((x) => x.body.to[0] === people.Ana.email) && sent.length === 2, JSON.stringify(conf2));

  // ===== 7. Avisos de Resend (webhook) =========================================================================================
  process.env.RESEND_WEBHOOK_SECRET = WH_SECRET;
  const betoMsg = m1.find((m) => m.recipient.customerId === people.Beto.id)!;
  const camiMsg = m1.find((m) => m.recipient.customerId === people.Cami.id)!;
  let h = await hook(signedWebhook({ type: "email.delivered", data: { email_id: betoMsg.providerId } }));
  check("email.delivered: el mensaje pasa de enviado a entregado", h.status === 200 && h.body.changed === true && (await prisma.marketingMessage.findUnique({ where: { id: betoMsg.id } }))?.status === "DELIVERED");
  h = await hook(signedWebhook({ type: "email.delivered", data: { email_id: betoMsg.providerId } }));
  check("el mismo aviso repetido no cambia nada", h.status === 200 && h.body.changed === false);
  h = await hook(signedWebhook({ type: "email.bounced", data: { email_id: camiMsg.providerId } }));
  const camiAfter = await prisma.marketingMessage.findUnique({ where: { id: camiMsg.id } });
  check("email.bounced: el mensaje pasa a fallido con su motivo", h.body.changed === true && camiAfter?.status === "FAILED" && camiAfter.errorCode === "bounced");
  h = await hook(signedWebhook({ type: "email.bounced", data: { email_id: betoMsg.providerId } }));
  check("un rebote tardío no pisa un mensaje ya entregado", h.body.changed === false && (await prisma.marketingMessage.findUnique({ where: { id: betoMsg.id } }))?.status === "DELIVERED");
  h = await hook(signedWebhook({ type: "email.complained", data: { email_id: betoMsg.providerId } }));
  const betoConsent = await consentOf(people.Beto.id);
  check("email.complained (marcó spam): baja inmediata, con su origen en el libro", h.body.changed === true && betoConsent?.status === "REVOKED" && betoConsent.source === "COMPLAINT");
  check("…y el mensaje sigue como entregado (se entregó)", (await prisma.marketingMessage.findUnique({ where: { id: betoMsg.id } }))?.status === "DELIVERED");
  h = await hook(signedWebhook({ type: "email.complained", data: { email_id: betoMsg.providerId } }));
  check("repetir el aviso de spam no cambia nada", h.body.changed === false && (await events(people.Beto.id)).length === 2);
  h = await hook(signedWebhook({ type: "email.opened", data: { email_id: betoMsg.providerId } }));
  check("eventos que no usamos (abierto, clic...) se aceptan y se ignoran", h.status === 200 && h.body.ignored === true);
  h = await hook(signedWebhook({ type: "email.delivered", data: { email_id: "re_que_no_existe" } }));
  check("un aviso de un mail que no es nuestro: 200 y sin efecto", h.status === 200 && h.body.matched === false);
  const evilWithOtherSecret = await hook(signedWebhook({ type: "email.complained", data: { email_id: camiMsg.providerId } }, { secret: "whsec_" + Buffer.from("otra").toString("base64") }));
  check("un aviso con firma ajena se rechaza (401) y NO da de baja a nadie", evilWithOtherSecret.status === 401 && (await consentOf(people.Cami.id))?.status === "GRANTED");
  const stale = await hook(signedWebhook({ type: "email.complained", data: { email_id: camiMsg.providerId } }, { ts: Math.floor(Date.now() / 1000) - 3600 }));
  check("un aviso viejo (1 h) se rechaza", stale.status === 401 && (await consentOf(people.Cami.id))?.status === "GRANTED");
  const unsigned = await webhookPost(new Request("http://x/api/webhooks/resend", { method: "POST", body: JSON.stringify({ type: "email.complained", data: { email_id: camiMsg.providerId } }) }));
  check("sin firma: 401", unsigned.status === 401 && (await consentOf(people.Cami.id))?.status === "GRANTED");
  delete process.env.RESEND_WEBHOOK_SECRET;
  const noSecret = await hook(signedWebhook({ type: "email.complained", data: { email_id: camiMsg.providerId } }));
  check("sin RESEND_WEBHOOK_SECRET configurado: 503 y no procesa nada", noSecret.status === 503 && (await consentOf(people.Cami.id))?.status === "GRANTED");

  // ===== 8. Envío por tandas desde el panel ================================================================================================
  unregisterProvider("EMAIL");
  registerProvider(provider);
  const bulk = await prisma.marketingCampaign.findFirstOrThrow({ where: { id: c1 } });
  void bulk;
  for (let i = 0; i < 60; i++) {
    const c = await prisma.customer.create({ data: { tenantId: a.id, phone: `5493469${String(i).padStart(6, "0")}`, firstName: `Masivo${i}`, lastName: "Z", email: `masivo${i}@example.com` } });
    await grant(a.id, c.id);
  }
  // La audiencia es "todos": para entonces Ana y Beto están dados de baja, Dani nunca aceptó y el resto ya pasó el descanso entre campañas.
  const segId = seg.segment.id;
  const c3r = await createCampaign(a.id, "zz", { ...base, name: "C3 masiva", segmentId: segId, offerType: "NONE", offerValue: null, offerValidDays: null, body: PLAIN });
  if (!c3r.ok) throw new Error("c3");
  const c3 = c3r.campaign.id;
  const later2 = at(20);
  const conf3 = await confirmCampaign(a.id, "zz", c3, later2);
  if (!conf3.ok) throw new Error("conf3 " + conf3.error);
  const eligible3 = conf3.data.eligible;
  const hdrs = (tenantId: string) => ({ "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" });
  const callDispatch = async (tenantId: string) => {
    const res = await dispatchRoute(new Request("http://x/api/admin/marketing/campaigns/x/dispatch", { method: "POST", headers: hdrs(tenantId) }), { params: { id: c3 } });
    return { status: res.status, body: await res.json() };
  };
  check("otro local no puede enviar tandas de una campaña ajena (404)", (await callDispatch(b.id)).status === 404);
  sent = [];
  if (isQuietHour(new Date())) {
    const d = await callDispatch(a.id);
    check("(es de noche en Argentina) la tanda no envía y avisa por qué", d.status === 200 && d.body.stopped === "quiet_hours" && d.body.sent === 0 && sent.length === 0 && d.body.remaining === eligible3, JSON.stringify(d.body));
    results.push("INFO  las tandas se probaron solo en horario de silencio; correr de nuevo de día para probar el recorrido completo");
  } else {
    const d1 = await callDispatch(a.id);
    check("primera tanda: salen 50 y avisa cuántos quedan", d1.status === 200 && d1.body.sent === 50 && d1.body.remaining === eligible3 - 50 && d1.body.status === "SENDING", JSON.stringify(d1.body));
    let guard = 0;
    let last = d1;
    while (last.body.remaining > 0 && guard++ < 10) last = await callDispatch(a.id);
    check("siguiendo con las tandas llegan todos, una sola vez cada uno", last.body.finished === true && last.body.status === "FINISHED" && last.body.remaining === 0 && sent.length === eligible3 && new Set(sent.map((x) => x.body.to[0])).size === eligible3, `${sent.length}/${eligible3}`);
    const after = await callDispatch(a.id);
    check("pedir otra tanda con la campaña terminada no envía nada", after.body.stopped === "not_active" && after.body.sent === 0 && sent.length === eligible3);
    // Dos tandas a la vez sobre una campaña nueva: ningún mail sale dos veces.
    const c4r = await createCampaign(a.id, "zz", { ...base, name: "C4 a la vez", segmentId: segId, offerType: "NONE", offerValue: null, offerValidDays: null, body: PLAIN });
    if (!c4r.ok) throw new Error("c4");
    const conf4 = await confirmCampaign(a.id, "zz", c4r.campaign.id, at(40));
    sent = [];
    const par = await Promise.all([0, 1, 2].map(() => dispatchRoute(new Request("http://x", { method: "POST", headers: hdrs(a.id) }), { params: { id: c4r.campaign.id } }).then((r) => r.json())));
    const emails = sent.map((x) => x.body.to[0]);
    check("tres tandas simultáneas de la misma campaña: nadie recibe dos mails", conf4.ok && new Set(emails).size === emails.length && emails.length <= 50 * 3, `${emails.length} mails, ${new Set(emails).size} distintos`);
    void par;
  }

  // ===== 9. Tope diario GLOBAL de Blend: 100 mails por día, entre todos los locales ==========================================
  check("el tope diario de Blend es de 100 mails", DAILY_SEND_LIMIT === 100);
  const dayShared = at(60);
  const noonShared = new Date(Date.UTC(dayShared.getUTCFullYear(), dayShared.getUTCMonth(), dayShared.getUTCDate(), 15, 0)); // 12:00 en Argentina
  const capShared = (await countSentToday(noonShared)) + 3; // "lo que ya salió ese día + 3"
  const cAr = await createCampaign(a.id, "zz", { ...base, name: "C5 local A", offerType: "NONE", offerValue: null, offerValidDays: null, body: PLAIN });
  if (!cAr.ok) throw new Error("c5");
  const confA = await confirmCampaign(a.id, "zz", cAr.campaign.id, noonShared);
  const segB = await createSegment(b.id, "zz", { name: "Todos B", description: null, filter: { match: "all", conditions: [] } });
  if (!segB.ok) throw new Error("segB");
  const cBr = await createCampaign(b.id, "zz", { ...base, name: "C5 local B", segmentId: segB.segment.id, offerType: "NONE", offerValue: null, offerValidDays: null, body: PLAIN });
  if (!cBr.ok) throw new Error("c5b");
  const confB = await confirmCampaign(b.id, "zz", cBr.campaign.id, noonShared);
  sent = [];
  const sA = await runDispatch(a.id, cAr.campaign.id, { now: noonShared, ignoreQuietHours: true, dailyLimit: capShared });
  check("local A pide primero: salen 3 y se corta por el tope diario", confA.ok && confB.ok && sA.sent === 3 && sA.stopped === "daily_limit" && sent.length === 3, JSON.stringify(sA));
  sent = [];
  const sB = await runDispatch(b.id, cBr.campaign.id, { now: noonShared, ignoreQuietHours: true, dailyLimit: capShared });
  check("local B llega después: el tope ya está usado (es de TODO Blend), no sale nada y queda para mañana", sB.sent === 0 && sB.stopped === "daily_limit" && sent.length === 0 && (await prisma.marketingMessage.count({ where: { tenantId: b.id, campaignId: cBr.campaign.id, status: "SENT" } })) === 0, JSON.stringify(sB));
  check("el contador del día suma los dos locales", (await countSentToday(noonShared)) === capShared);
  const nextDayShared = new Date(noonShared.getTime() + DAY);
  sent = [];
  const sB2 = await runDispatch(b.id, cBr.campaign.id, { now: nextDayShared, ignoreQuietHours: true });
  check("al día siguiente le toca a B: sale su mail", sB2.sent === 1 && sB2.finished && sent.length === 1 && sent[0].body.to[0] === bob.email, JSON.stringify(sB2));
  const sA2 = await runDispatch(a.id, cAr.campaign.id, { now: nextDayShared, ignoreQuietHours: true });
  const aEmails = (await prisma.marketingMessage.findMany({ where: { campaignId: cAr.campaign.id, status: "SENT" }, include: { recipient: { include: { customer: true } } } })).map((m) => m.recipient.customer.email);
  check("y A retoma lo que le faltaba, sin repetir a nadie", sA2.sent > 0 && new Set(aEmails).size === aEmails.length, `${aEmails.length} enviados`);

  // Con el tope por defecto (100) y muchos destinatarios: ese día salen exactamente 100 y el resto espera.
  for (let i = 0; i < 60; i++) {
    const c = await prisma.customer.create({ data: { tenantId: a.id, phone: `5493471${String(i).padStart(6, "0")}`, firstName: `Extra${i}`, lastName: "Z", email: `extra${i}@example.com` } });
    await grant(a.id, c.id);
  }
  const day100 = at(90);
  const noon100 = new Date(Date.UTC(day100.getUTCFullYear(), day100.getUTCMonth(), day100.getUTCDate(), 15, 0));
  const cBig = await createCampaign(a.id, "zz", { ...base, name: "C6 más de 100", offerType: "NONE", offerValue: null, offerValidDays: null, body: PLAIN });
  if (!cBig.ok) throw new Error("c6");
  const confBig = await confirmCampaign(a.id, "zz", cBig.campaign.id, noon100);
  const eligibleBig = confBig.ok ? confBig.data.eligible : 0;
  sent = [];
  let lastBig = await runDispatch(a.id, cBig.campaign.id, { now: noon100, ignoreQuietHours: true });
  for (let i = 0; i < 5 && lastBig.stopped === null && !lastBig.finished; i++) lastBig = await runDispatch(a.id, cBig.campaign.id, { now: noon100, ignoreQuietHours: true });
  check(`con ${eligibleBig} destinatarios y el tope por defecto: ese día salen EXACTAMENTE 100 y se corta`, eligibleBig > 100 && sent.length === 100 && lastBig.stopped === "daily_limit" && (await countSentToday(noon100)) === 100, `${sent.length} salieron, ${eligibleBig} elegibles, ${lastBig.stopped}`);
  const resto = await runDispatch(a.id, cBig.campaign.id, { now: new Date(noon100.getTime() + DAY), ignoreQuietHours: true });
  check("al día siguiente sale el resto, sin repetir a nadie de los 100 de ayer", resto.sent === eligibleBig - 100 && new Set(sent.map((x) => x.body.to[0])).size === eligibleBig, `${resto.sent} el 2º día, ${new Set(sent.map((x) => x.body.to[0])).size} distintos de ${eligibleBig}`);
} catch (err) {
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).stack ?? (err as Error).message}`);
} finally {
  unregisterProvider("EMAIL");
  delete process.env.RESEND_WEBHOOK_SECRET;
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-mk6" } } });
  results.push(`${left === 0 ? "OK  " : "FAIL"} limpieza: quedan ${left} locales zz-mk6`);
  if (left !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
