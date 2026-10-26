import https from "node:https";
import type { AddressInfo } from "node:net";
import forge from "node-forge";

// Hay que fijarlo ANTES de cargar nada que abra conexiones: el servidor falso usa un certificado propio.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { canAccess } from "../src/lib/permissions";
import { arDateCompact } from "../src/lib/arca";
import { verifyInvoice, getOrderFiscal } from "../src/lib/fiscal";
import { GET as configRoute } from "../src/app/api/admin/fiscal/route";
import { PUT as profileRoute } from "../src/app/api/admin/fiscal/profile/route";
import { GET as listRoute } from "../src/app/api/admin/fiscal/invoices/route";
import { GET as oneRoute } from "../src/app/api/admin/fiscal/invoices/[id]/route";
import { GET as orderRoute } from "../src/app/api/admin/fiscal/orders/[orderId]/route";
import { POST as invoiceRoute } from "../src/app/api/admin/fiscal/orders/[orderId]/invoice/route";
import { POST as creditRoute } from "../src/app/api/admin/fiscal/orders/[orderId]/credit-note/route";

// Factura electrónica, flujo completo con datos reales de la base y un ARCA FALSO (servidor https
// local que imita WSAA y WSFEv1; solo existe en esta prueba). Crea locales temporales (zz-arca-),
// los prueba y los borra. Se corre con:
//   npx.cmd tsx --env-file=.env scripts/verify-arca-flow.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();

// --- ARCA falso -------------------------------------------------------------------------------------------
const mock = {
  wsaaCalls: 0,
  caeCalls: 0,
  last: new Map<string, number>(),
  vouchers: new Map<string, { cae: string; date: string; total: string; docTipo: string; docNro: string }>(),
  requests: [] as string[],
  failNextCae: null as null | { code: string; msg: string },
  dropAfterAuth: false,
  caeSeq: 70000000000000,
};
const tag = (body: string, name: string) => new RegExp(`<ar:${name}>([^<]*)</ar:${name}>`).exec(body)?.[1] ?? "";

function soap(inner: string) {
  return `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${inner}</soap:Body></soap:Envelope>`;
}

const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = "02";
cert.validity.notBefore = new Date(Date.now() - 86400000);
cert.validity.notAfter = new Date(Date.now() + 86400000);
const attrs = [{ name: "commonName", value: "127.0.0.1" }];
cert.setSubject(attrs);
cert.setIssuer(attrs);
cert.sign(keys.privateKey, forge.md.sha256.create());
const certPem = forge.pki.certificateToPem(cert);
const keyPem = forge.pki.privateKeyToPem(keys.privateKey);

const server = https.createServer({ key: keyPem, cert: certPem }, (req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    const reply = (xml: string) => {
      res.writeHead(200, { "Content-Type": "text/xml" });
      res.end(soap(xml));
    };
    if (req.url === "/wsaa") {
      mock.wsaaCalls++;
      const exp = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
      const inner = `<?xml version="1.0"?><loginTicketResponse><header><expirationTime>${exp}</expirationTime></header><credentials><token>MOCKTOKEN</token><sign>MOCKSIGN</sign></credentials></loginTicketResponse>`;
      return reply(`<loginCmsResponse><loginCmsReturn>${inner.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</loginCmsReturn></loginCmsResponse>`);
    }
    const action = String(req.headers.soapaction ?? "").replace(/"/g, "");
    mock.requests.push(action.split("/").pop() + ":" + body);
    const pto = tag(body, "PtoVta");
    if (action.endsWith("FECompUltimoAutorizado")) {
      const n = mock.last.get(`${pto}-${tag(body, "CbteTipo")}`) ?? 0;
      return reply(`<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><PtoVta>${pto}</PtoVta><CbteTipo>${tag(body, "CbteTipo")}</CbteTipo><CbteNro>${n}</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>`);
    }
    if (action.endsWith("FECAESolicitar")) {
      mock.caeCalls++;
      const tipo = tag(body, "CbteTipo");
      const nro = Number(tag(body, "CbteDesde"));
      const key = `${pto}-${tipo}`;
      const err = mock.failNextCae;
      if (err) {
        mock.failNextCae = null;
        return reply(`<FECAESolicitarResponse><FECAESolicitarResult><Errors><Err><Code>${err.code}</Code><Msg>${err.msg}</Msg></Err></Errors></FECAESolicitarResult></FECAESolicitarResponse>`);
      }
      if (nro !== (mock.last.get(key) ?? 0) + 1) {
        return reply(`<FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><Resultado>R</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><Resultado>R</Resultado><Observaciones><Obs><Code>10016</Code><Msg>El numero de comprobante no es correlativo</Msg></Obs></Observaciones></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse>`);
      }
      mock.last.set(key, nro);
      const cae = String(++mock.caeSeq);
      mock.vouchers.set(`${key}-${nro}`, { cae, date: tag(body, "CbteFch"), total: tag(body, "ImpTotal"), docTipo: tag(body, "DocTipo"), docNro: tag(body, "DocNro") });
      if (mock.dropAfterAuth) {
        mock.dropAfterAuth = false;
        req.socket.destroy(); // ARCA autorizó, pero la respuesta nunca llega
        return;
      }
      return reply(`<FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><Resultado>A</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><Resultado>A</Resultado><CAE>${cae}</CAE><CAEFchVto>${arDateCompact(new Date(Date.now() + 10 * 86400000))}</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse>`);
    }
    if (action.endsWith("FECompConsultar")) {
      const v = mock.vouchers.get(`${pto}-${tag(body, "CbteTipo")}-${tag(body, "CbteNro")}`);
      if (!v) return reply(`<FECompConsultarResponse><FECompConsultarResult><Errors><Err><Code>602</Code><Msg>No existen datos</Msg></Err></Errors></FECompConsultarResult></FECompConsultarResponse>`);
      return reply(`<FECompConsultarResponse><FECompConsultarResult><ResultGet><DocTipo>${v.docTipo}</DocTipo><DocNro>${v.docNro}</DocNro><CbteFch>${v.date}</CbteFch><ImpTotal>${v.total}</ImpTotal><CodAutorizacion>${v.cae}</CodAutorizacion><FchVto>${arDateCompact(new Date(Date.now() + 10 * 86400000))}</FchVto></ResultGet></FECompConsultarResult></FECompConsultarResponse>`);
    }
    res.writeHead(500);
    res.end("?");
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as AddressInfo).port;
process.env.ARCA_WSAA_URL_TEST = `https://127.0.0.1:${port}/wsaa`;
process.env.ARCA_WSFE_URL_TEST = `https://127.0.0.1:${port}/wsfe`;
process.env.ARCA_CERT_TEST = certPem;
process.env.ARCA_KEY_TEST = keyPem;
delete process.env.ARCA_CERT_PROD;
delete process.env.ARCA_KEY_PROD;
process.env.ARCA_REPRESENTATIVE_CUIT = "20-12345678-6";
process.env.ARCA_CERT_ALIAS = "blend-test";

const hdr = (tenantId: string, role = "MANAGER") => ({
  "x-tenant-id": tenantId,
  "x-user-name": "zz-tester",
  "x-user-role": role,
  "content-type": "application/json",
});
const req = (tenantId: string, method: string, body?: unknown) =>
  new Request("http://localhost/api/x", { method, headers: hdr(tenantId), body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (orderId: string) => ({ params: { orderId } });
const j = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) });

// El token de ARCA es global (no por local): se guarda el que hubiera y se restaura al terminar.
const savedToken = await prisma.arcaAuthToken.findUnique({ where: { mode_service: { mode: "TEST", service: "wsfe" } } });
if (savedToken) await prisma.arcaAuthToken.delete({ where: { id: savedToken.id } });

const ids: string[] = [];
try {
  const a = await prisma.tenant.create({ data: { slug: `zz-arca-a-${stamp}`, name: "zz arca A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-arca-b-${stamp}`, name: "zz arca B", settings: { create: { storeName: "Local B" } } } });
  ids.push(a.id, b.id);
  const CUIT = "20123456786";

  let n = 1;
  async function makeOrder(tenantId: string, opts: { total?: number; status?: "DELIVERED" | "CANCELLED" | "PENDING"; delivery?: number } = {}) {
    return prisma.order.create({
      data: {
        tenantId, number: n++, numberPeriod: "2026-10", orderType: "DELIVERY", customerFirstName: "Ana", customerLastName: "Z",
        customerPhone: "5491100000001", total: opts.total ?? 13500, deliveryFee: opts.delivery ?? 1500, status: opts.status ?? "DELIVERED",
        items: { create: [{ productName: "Doble Cheddar", price: 8000, quantity: 2, options: { create: [{ name: "Doble", price: 0 }, { name: "Bacon", price: 500 }] } }] },
      },
    });
  }

  // ----- Integración apagada -----------------------------------------------------------------------------
  let r = await j(await configRoute(req(a.id, "GET")));
  check("integración apagada: la configuración responde 409", r.status === 409, r.body?.error);
  const o0 = await makeOrder(a.id);
  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(o0.id)));
  check("integración apagada: emitir responde 409", r.status === 409);

  await activateIntegration(a.id, "arca", { billingStartsAt: null });
  await activateIntegration(b.id, "arca", { billingStartsAt: null });

  r = await j(await configRoute(req(a.id, "GET")));
  check("integración activa: configuración sin perfil y con certificado de pruebas listo", r.status === 200 && r.body.profile === null && r.body.certificateReady.TEST === true && r.body.certificateReady.PRODUCTION === false && r.body.blendCuit === "20123456786" && r.body.blendAlias === "blend-test", JSON.stringify(r.body));

  // ----- Perfil fiscal -----------------------------------------------------------------------------------
  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(o0.id)));
  check("sin datos fiscales: emitir pide completarlos (409)", r.status === 409 && /datos fiscales/i.test(r.body.error), r.body?.error);

  const profile = { cuit: "20-12345678-6", legalName: "Local A SRL", pointOfSale: 3, businessAddress: "Calle 123, Ciudad", activityStartDate: "2020-03-01", grossIncomeNumber: "901-1", mode: "TEST" };
  r = await j(await profileRoute(req(a.id, "PUT", { ...profile, cuit: "20-12345678-5" })));
  check("perfil: CUIT con dígito verificador mal → 400", r.status === 400 && /CUIT/.test(r.body.error), r.body?.error);
  r = await j(await profileRoute(req(a.id, "PUT", { ...profile, pointOfSale: 0 })));
  check("perfil: punto de venta 0 → 400", r.status === 400);
  r = await j(await profileRoute(req(a.id, "PUT", { ...profile, mode: "PRODUCTION" })));
  check("perfil: pasar a producción sin certificado de producción → 409", r.status === 409, r.body?.error);
  r = await j(await profileRoute(req(a.id, "PUT", profile)));
  check("perfil: se guarda (CUIT sin guiones)", r.status === 200 && r.body.cuit === CUIT && r.body.pointOfSale === 3 && r.body.activityStartDate === "2020-03-01", JSON.stringify(r.body));
  r = await j(await profileRoute(req(a.id, "PUT", { ...profile, legalName: "Local A SA" })));
  check("perfil: se puede editar", r.status === 200 && r.body.legalName === "Local A SA");
  const profileAudit = await prisma.auditLog.findMany({ where: { tenantId: a.id, action: "FISCAL_PROFILE_CHANGED" } });
  check("perfil: queda registrado en la auditoría (2 cambios)", profileAudit.length === 2 && profileAudit[0].actorUsername === "zz-tester");
  r = await j(await configRoute(req(b.id, "GET")));
  check("perfil: el otro local no ve el perfil de A", r.status === 200 && r.body.profile === null);

  // ----- Emitir una factura -------------------------------------------------------------------------------
  const o1 = await makeOrder(a.id);
  const wsaaBefore = mock.wsaaCalls;
  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(o1.id)));
  const inv1 = r.body;
  check("factura: se emite (201), Factura C 0003-00000001 con CAE", r.status === 201 && inv1.cbteTipo === 11 && inv1.voucherNumber === "0003-00000001" && /^\d{14}$/.test(inv1.cae) && inv1.mode === "TEST" && inv1.total === 13500, JSON.stringify(r.body).slice(0, 200));
  check("factura: líneas del pedido (producto + envío + descuentos) suman el total", inv1.items.length === 3 && inv1.items.reduce((s: number, l: { subtotal: number }) => s + l.subtotal, 0) === 13500 && inv1.items[0].description === "Doble Cheddar (Doble, Bacon)");
  check("factura: copia los datos del emisor", inv1.emitterCuit === CUIT && inv1.emitterName === "Local A SA" && inv1.emitterAddress === "Calle 123, Ciudad" && inv1.emitterGrossIncome === "901-1");
  check("factura: QR oficial de ARCA", inv1.qrUrl.startsWith("https://www.afip.gob.ar/fe/qr/?p="));
  const sent = mock.requests.find((q) => q.startsWith("FECAESolicitar:")) ?? "";
  check("ARCA recibió: CUIT del local, Factura C, consumidor final, importe y condición IVA", sent.includes(`<ar:Cuit>${CUIT}</ar:Cuit>`) && tag(sent, "CbteTipo") === "11" && tag(sent, "DocTipo") === "99" && tag(sent, "ImpTotal") === "13500.00" && tag(sent, "CondicionIVAReceptorId") === "5" && tag(sent, "PtoVta") === "3" && tag(sent, "CbteDesde") === "1");
  check("el token de ARCA se pidió una sola vez", mock.wsaaCalls - wsaaBefore === 1, `${mock.wsaaCalls - wsaaBefore}`);

  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(o1.id)));
  check("factura: el mismo pedido no se factura dos veces (409)", r.status === 409 && /ya tiene factura/i.test(r.body.error), r.body?.error);
  r = await j(await invoiceRoute(req(b.id, "POST", {}), ctx(o1.id)));
  check("aislamiento: otro local no puede facturar un pedido ajeno (409 sin perfil / 404)", r.status === 409 || r.status === 404, `${r.status} ${r.body?.error}`);
  await prisma.fiscalProfile.create({ data: { tenantId: b.id, cuit: "27111111113", legalName: "B", pointOfSale: 1, businessAddress: "Otra calle 1", mode: "TEST" } });
  r = await j(await invoiceRoute(req(b.id, "POST", {}), ctx(o1.id)));
  check("aislamiento: con perfil propio, el pedido de A sigue siendo inexistente para B (404)", r.status === 404, `${r.status}`);
  r = await j(await oneRoute(req(b.id, "GET"), { params: { id: inv1.id } }));
  check("aislamiento: B no puede leer la factura de A (404)", r.status === 404);
  r = await j(await oneRoute(req(a.id, "GET"), { params: { id: inv1.id } }));
  check("el comprobante se lee por id desde su local", r.status === 200 && r.body.id === inv1.id);

  const oc = await makeOrder(a.id, { status: "CANCELLED" });
  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(oc.id)));
  check("pedido cancelado: no se factura (409)", r.status === 409 && /cancelado/i.test(r.body.error));
  r = await j(await invoiceRoute(req(a.id, "POST", { docType: 96, docNumber: "12" }), ctx(oc.id)));
  check("DNI inválido → 400", r.status === 400 && /DNI/.test(r.body.error), r.body?.error);

  // ----- Con DNI, nombre y errores de ARCA ------------------------------------------------------------------
  const o2 = await makeOrder(a.id, { total: 5000, delivery: 0 });
  mock.failNextCae = { code: "10015", msg: "El DocNro es obligatorio para este importe" };
  r = await j(await invoiceRoute(req(a.id, "POST", { docType: 96, docNumber: "30.111.222", name: "Juan Pérez" }), ctx(o2.id)));
  check("ARCA rechaza: 502 con el motivo y sin comprobante guardado", r.status === 502 && /10015/.test(r.body.error) && (await prisma.fiscalInvoice.count({ where: { orderId: o2.id } })) === 0, r.body?.error);
  mock.failNextCae = { code: "600", msg: "ValidacionDeToken: No pasó la validación" };
  r = await j(await invoiceRoute(req(a.id, "POST", { docType: 96, docNumber: "30111222" }), ctx(o2.id)));
  check("CUIT sin delegación: 409 con explicación", r.status === 409 && /delegó/.test(r.body.error), r.body?.error);
  r = await j(await invoiceRoute(req(a.id, "POST", { docType: 96, docNumber: "30.111.222", name: "Juan Pérez" }), ctx(o2.id)));
  const inv2 = r.body;
  check("con DNI y nombre: se emite, número 2, receptor guardado", r.status === 201 && inv2.number === 2 && inv2.receiverDocType === 96 && inv2.receiverDocNumber === "30111222" && inv2.receiverName === "Juan Pérez", JSON.stringify(r.body).slice(0, 160));
  const sent2 = mock.requests.filter((q) => q.startsWith("FECAESolicitar:")).pop() ?? "";
  check("ARCA recibió el DNI sin puntos", tag(sent2, "DocTipo") === "96" && tag(sent2, "DocNro") === "30111222");

  // ----- Nota de crédito ------------------------------------------------------------------------------------
  const oNo = await makeOrder(a.id);
  r = await j(await creditRoute(req(a.id, "POST"), ctx(oNo.id)));
  check("nota de crédito sin factura previa → 404", r.status === 404);
  r = await j(await creditRoute(req(a.id, "POST"), ctx(o1.id)));
  const nc1 = r.body;
  check("nota de crédito: Nota C 0003-00000001 por el total, ligada a la factura", r.status === 201 && nc1.cbteTipo === 13 && nc1.voucherNumber === "0003-00000001" && nc1.total === 13500 && nc1.relatedId === inv1.id && nc1.kind === "CREDIT_NOTE", JSON.stringify(r.body).slice(0, 160));
  const sentNc = mock.requests.filter((q) => q.startsWith("FECAESolicitar:")).pop() ?? "";
  check("ARCA recibió el comprobante asociado (Factura C 3-1 del mismo CUIT)", /<ar:CbteAsoc><ar:Tipo>11<\/ar:Tipo><ar:PtoVta>3<\/ar:PtoVta><ar:Nro>1<\/ar:Nro><ar:Cuit>20123456786<\/ar:Cuit>/.test(sentNc));
  r = await j(await creditRoute(req(a.id, "POST"), ctx(o1.id)));
  check("nota de crédito: una sola por factura (409)", r.status === 409);
  r = await j(await orderRoute(req(a.id, "GET"), ctx(o1.id)));
  check("estado del pedido: tiene factura y nota de crédito", r.status === 200 && r.body.invoice?.id === inv1.id && r.body.creditNote?.id === nc1.id);
  r = await j(await orderRoute(req(a.id, "GET"), ctx(o2.id)));
  check("estado del pedido 2: factura sin nota de crédito", r.body.invoice?.id === inv2.id && r.body.creditNote === null);

  // ----- Concurrencia -----------------------------------------------------------------------------------------
  const batch = await Promise.all([1, 2, 3, 4, 5].map(() => makeOrder(a.id)));
  const t0 = Date.now();
  const rs = await Promise.all(batch.map(async (o) => j(await invoiceRoute(req(a.id, "POST", {}), ctx(o.id)))));
  const numbers = rs.map((x) => x.body.number).sort((x, y) => x - y);
  check("concurrencia: 5 facturas a la vez, todas OK y con números correlativos sin repetir", rs.every((x) => x.status === 201) && JSON.stringify(numbers) === JSON.stringify([3, 4, 5, 6, 7]), `${rs.map((x) => x.status)} ${numbers} (${Date.now() - t0} ms)`);
  const o3 = batch[0];
  const [d1, d2] = await Promise.all([j(await invoiceRoute(req(a.id, "POST", {}), ctx(o3.id))), j(await invoiceRoute(req(a.id, "POST", {}), ctx(o3.id)))]);
  check("concurrencia: dos clics sobre el mismo pedido → siempre 409", d1.status === 409 && d2.status === 409);

  // ----- Corte entre ARCA y la base ---------------------------------------------------------------------------
  const oCut = await makeOrder(a.id, { total: 7777, delivery: 0 });
  const callsBefore = mock.caeCalls;
  mock.dropAfterAuth = true;
  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(oCut.id)));
  check("corte: ARCA autorizó pero la respuesta no llegó → 504 y nada guardado", r.status === 504 && (await prisma.fiscalInvoice.count({ where: { orderId: oCut.id } })) === 0, `${r.status} ${r.body?.error}`);
  const orphanNumber = mock.last.get("3-11") ?? 0;
  r = await j(await invoiceRoute(req(a.id, "POST", {}), ctx(oCut.id)));
  check("corte: al reintentar se recupera el comprobante de ARCA, sin emitir un duplicado", r.status === 201 && r.body.number === orphanNumber && mock.caeCalls === callsBefore + 1 && (mock.last.get("3-11") ?? 0) === orphanNumber, `número ${r.body?.number} vs ${orphanNumber}; llamadas ${mock.caeCalls - callsBefore}`);

  // ----- Verificar en ARCA ---------------------------------------------------------------------------------------
  const v = await verifyInvoice(a.id, inv1.id);
  check("verificar en ARCA: el comprobante existe con el mismo CAE", v.ok && v.data.matches === true);
  await prisma.fiscalInvoice.update({ where: { id: inv2.id }, data: { cae: "99999999999999" } });
  const v2 = await verifyInvoice(a.id, inv2.id);
  check("verificar en ARCA: detecta un CAE distinto", v2.ok && v2.data.matches === false);
  await prisma.fiscalInvoice.update({ where: { id: inv2.id }, data: { cae: inv2.cae } });

  // ----- Listado, auditoría, base ---------------------------------------------------------------------------------
  r = await j(await listRoute(req(a.id, "GET")));
  check("listado: 9 comprobantes de A (8 facturas + 1 nota de crédito) y ninguno de B", r.status === 200 && r.body.length === 9 && r.body.every((x: { emitterCuit: string }) => x.emitterCuit === CUIT), `${r.body?.length}`);
  r = await j(await listRoute(req(b.id, "GET")));
  check("listado: B no ve nada", r.status === 200 && r.body.length === 0);
  const audit = await prisma.auditLog.findMany({ where: { tenantId: a.id, action: { in: ["INVOICE_ISSUED", "CREDIT_NOTE_ISSUED"] } } });
  check("auditoría: 8 facturas y 1 nota de crédito registradas con su CAE", audit.filter((x) => x.action === "INVOICE_ISSUED").length === 8 && audit.filter((x) => x.action === "CREDIT_NOTE_ISSUED").length === 1 && audit.every((x) => (x.after as { cae?: string }).cae));
  const dupNumber = await prisma.fiscalInvoice.groupBy({ by: ["pointOfSale", "cbteTipo", "number"], where: { tenantId: a.id }, _count: { _all: true }, having: { number: { _count: { gt: 1 } } } });
  check("base: ningún número repetido por punto de venta y tipo", dupNumber.length === 0);
  const orderRow = await prisma.order.findUnique({ where: { id: o1.id } });
  check("la factura no toca el pedido (total y estado intactos)", orderRow?.total === 13500 && orderRow.status === "DELIVERED");
  const fs = await getOrderFiscal(a.id, o1.id);
  check("getOrderFiscal coincide con la ruta", fs.invoice?.id === inv1.id);

  // ----- Permisos -----------------------------------------------------------------------------------------------------
  check("permisos: la cocina NO puede emitir, ver comprobantes ni abrir la pantalla", !canAccess("KITCHEN", "POST", "/api/admin/fiscal/orders/x/invoice") && !canAccess("KITCHEN", "GET", "/api/admin/fiscal") && !canAccess("KITCHEN", "PUT", "/api/admin/fiscal/profile") && !canAccess("KITCHEN", "GET", "/admin/factura-electronica"));
  check("permisos: el gerente sí", canAccess("MANAGER", "POST", "/api/admin/fiscal/orders/x/invoice") && canAccess("MANAGER", "GET", "/admin/factura-electronica"));
} finally {
  server.close();
  // Los locales de prueba se borran con todo lo suyo (incluye facturas y notas de crédito ligadas entre sí).
  let cleanup = "ok";
  try {
    if (ids.length) await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  } catch (e) {
    cleanup = `ERROR ${(e as Error).message.slice(0, 200)}`;
  }
  check("limpieza: los locales de prueba se borran aunque tengan notas de crédito", cleanup === "ok", cleanup);
  const left = await prisma.fiscalInvoice.count({ where: { tenantId: { in: ids } } });
  check("limpieza: no queda ningún comprobante de prueba", left === 0);
  // Restaurar o borrar el token falso de ARCA.
  await prisma.arcaAuthToken.deleteMany({ where: { mode: "TEST", service: "wsfe" } });
  if (savedToken) await prisma.arcaAuthToken.create({ data: { mode: savedToken.mode, service: savedToken.service, token: savedToken.token, sign: savedToken.sign, expiresAt: savedToken.expiresAt } });
  check("limpieza: el token falso de ARCA no queda en la base", (await prisma.arcaAuthToken.count({ where: { token: "MOCKTOKEN" } })) === 0);
}

console.log(results.join("\n"));
console.log(failed ? `\n${failed} FALLARON` : `\n${results.length} chequeos OK`);
await prisma.$disconnect();
process.exit(failed ? 1 : 0);
