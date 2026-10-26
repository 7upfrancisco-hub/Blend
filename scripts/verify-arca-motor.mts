import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import forge from "node-forge";
import {
  ArcaError,
  arDateCompact,
  arDateIso,
  buildCaeRequestXml,
  buildLoginTicketRequest,
  parseCaeResponse,
  parseLoginResponse,
  parseCompactDate,
  requestNewTicket,
  signCms,
  xmlAll,
  xmlFirst,
} from "../src/lib/arca";
import { buildInvoiceItems } from "../src/lib/fiscal";
import { buildFiscalTicketHtml } from "../src/lib/fiscal-ticket";
import {
  type FiscalInvoiceDTO,
  buildQrUrl,
  formatCuit,
  formatVoucherNumber,
  isValidCuit,
  normalizeCuit,
  round2,
} from "../src/lib/fiscal-shared";

// Factura electrónica, motor de ARCA: firma, pedidos y respuestas con datos INVENTADOS, y una
// llamada real al WSAA de homologación con un certificado autofirmado (ARCA tiene que
// rechazarlo: prueba que la conexión y el formato llegan). No toca la base.
// Se corre con: npx.cmd tsx --env-file=.env scripts/verify-arca-motor.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

// --- CUIT y números ---------------------------------------------------------
check("CUIT válido (20-12345678-6)", isValidCuit("20-12345678-6"));
check("CUIT con dígito verificador mal", !isValidCuit("20-12345678-5"));
check("CUIT corto", !isValidCuit("2012345678"));
check("CUIT con letras", !isValidCuit("20-1234567a-6"));
check("normalizeCuit", normalizeCuit("20-12345678-6") === "20123456786");
check("formatCuit", formatCuit("20123456786") === "20-12345678-6");
check("formatVoucherNumber", formatVoucherNumber(3, 125) === "0003-00000125");
check("round2 sin error de punto flotante", round2(1.005) === 1.01 && round2(0.1 + 0.2) === 0.3);

// --- Fechas de Argentina ----------------------------------------------------
const lateUtc = new Date("2026-10-27T02:30:00Z"); // 26/10 23:30 en Argentina
check("fecha de Argentina (23:30 del 26 es el 26)", arDateCompact(lateUtc) === "20261026" && arDateIso(lateUtc) === "2026-10-26");
check("parseCompactDate conserva el día", arDateIso(parseCompactDate("20261031")) === "2026-10-31");

// --- Pedido de acceso y firma ----------------------------------------------
const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = "01";
cert.validity.notBefore = new Date(Date.now() - 86400000);
cert.validity.notAfter = new Date(Date.now() + 86400000 * 365);
const attrs = [
  { name: "commonName", value: "blend-test" },
  { name: "countryName", value: "AR" },
];
cert.setSubject(attrs);
cert.setIssuer(attrs);
cert.sign(keys.privateKey, forge.md.sha256.create());
const certPem = forge.pki.certificateToPem(cert);
const keyPem = forge.pki.privateKeyToPem(keys.privateKey);

const ltr = buildLoginTicketRequest(new Date("2026-10-26T15:00:00Z"));
check("loginTicketRequest: servicio wsfe y horas con -03:00", ltr.includes("<service>wsfe</service>") && /-03:00<\/generationTime>/.test(ltr) && /-03:00<\/expirationTime>/.test(ltr));
check("loginTicketRequest: generationTime 10 min antes", ltr.includes("<generationTime>2026-10-26T11:50:00-03:00</generationTime>"));

const cms = signCms(ltr, certPem, keyPem);
const dir = mkdtempSync(join(tmpdir(), "arca-"));
writeFileSync(join(dir, "cms.der"), Buffer.from(cms, "base64"));
let opensslOut = "";
try {
  opensslOut = execFileSync(
    "openssl",
    ["cms", "-verify", "-inform", "DER", "-in", join(dir, "cms.der"), "-noverify", "-signer", join(dir, "signer.pem")],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
} catch (e) {
  opensslOut = `ERROR ${(e as Error).message}`;
}
check("la firma CMS la verifica OpenSSL y devuelve el pedido original", opensslOut.includes("<loginTicketRequest") && opensslOut.includes("</loginTicketRequest>"), opensslOut.slice(0, 80));

// --- Respuesta de autenticación --------------------------------------------
const loginOk =
  `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><loginCmsResponse><loginCmsReturn>` +
  `&lt;?xml version="1.0" encoding="UTF-8" standalone="yes"?&gt;&lt;loginTicketResponse version="1.0"&gt;&lt;header&gt;&lt;expirationTime&gt;2026-10-27T03:00:00.000-03:00&lt;/expirationTime&gt;&lt;/header&gt;` +
  `&lt;credentials&gt;&lt;token&gt;TOKEN123&lt;/token&gt;&lt;sign&gt;SIGN456&lt;/sign&gt;&lt;/credentials&gt;&lt;/loginTicketResponse&gt;` +
  `</loginCmsReturn></loginCmsResponse></soapenv:Body></soapenv:Envelope>`;
const t = parseLoginResponse(loginOk);
check("parseLoginResponse: token, firma y vencimiento", t.token === "TOKEN123" && t.sign === "SIGN456" && t.expiresAt.toISOString() === "2026-10-27T06:00:00.000Z", t.expiresAt.toISOString());

const faultAlready = `<soapenv:Envelope xmlns:soapenv="x"><soapenv:Body><soapenv:Fault><faultcode>ns1:coe.alreadyAuthenticated</faultcode><faultstring>El CEE ya posee un TA valido para el acceso al WSN solicitado</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`;
try {
  parseLoginResponse(faultAlready);
  check("alreadyAuthenticated tira ArcaError", false);
} catch (e) {
  check("alreadyAuthenticated tira ArcaError marcado", e instanceof ArcaError && e.details.includes("alreadyAuthenticated"));
}

// --- Pedido de CAE ----------------------------------------------------------
const xml = buildCaeRequestXml({ token: "T<&>", sign: "S" }, "20123456786", {
  pointOfSale: 3,
  cbteTipo: 11,
  number: 8,
  date: new Date("2026-10-26T15:00:00Z"),
  total: 12345.5,
  receiverDocType: 99,
  receiverDocNumber: "0",
  receiverIvaCondition: 5,
});
const order = ["Concepto", "DocTipo", "DocNro", "CbteDesde", "CbteHasta", "CbteFch", "ImpTotal", "ImpTotConc", "ImpNeto", "ImpOpEx", "ImpTrib", "ImpIVA", "MonId", "MonCotiz", "CondicionIVAReceptorId"];
const positions = order.map((n) => xml.indexOf(`<ar:${n}>`));
check("FECAESolicitar: campos en el orden del WSDL", positions.every((p, i) => p > 0 && (i === 0 || p > positions[i - 1])));
check("FECAESolicitar: importes con 2 decimales y neto = total", xml.includes("<ar:ImpTotal>12345.50</ar:ImpTotal>") && xml.includes("<ar:ImpNeto>12345.50</ar:ImpNeto>") && xml.includes("<ar:ImpIVA>0.00</ar:ImpIVA>"));
check("FECAESolicitar: escapa el token y no manda CbtesAsoc en una factura", xml.includes("<ar:Token>T&lt;&amp;&gt;</ar:Token>") && !xml.includes("CbtesAsoc"));

const nc = buildCaeRequestXml({ token: "T", sign: "S" }, "20123456786", {
  pointOfSale: 3,
  cbteTipo: 13,
  number: 2,
  date: new Date("2026-10-26T15:00:00Z"),
  total: 100,
  receiverDocType: 96,
  receiverDocNumber: "30111222",
  receiverIvaCondition: 5,
  associated: { cbteTipo: 11, pointOfSale: 3, number: 8, cuit: "20123456786", date: new Date("2026-10-25T15:00:00Z") },
});
check("Nota de crédito: lleva el comprobante asociado, después de la condición IVA", nc.includes("<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>11</ar:Tipo>") && nc.indexOf("CondicionIVAReceptorId") < nc.indexOf("CbtesAsoc") && nc.includes("<ar:CbteFch>20261025</ar:CbteFch></ar:CbteAsoc>"));

// --- Respuestas de CAE ------------------------------------------------------
const approved =
  `<soap:Envelope><soap:Body><FECAESolicitarResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FECAESolicitarResult>` +
  `<FeCabResp><Cuit>20123456786</Cuit><PtoVta>3</PtoVta><CbteTipo>11</CbteTipo><Resultado>A</Resultado></FeCabResp>` +
  `<FeDetResp><FECAEDetResponse><Concepto>1</Concepto><CbteDesde>8</CbteDesde><Resultado>A</Resultado><CAE>76123456789012</CAE><CAEFchVto>20261105</CAEFchVto></FECAEDetResponse></FeDetResp>` +
  `</FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>`;
const ok = parseCaeResponse(approved, 8);
check("CAE aprobado", ok.cae === "76123456789012" && arDateIso(ok.caeDueDate) === "2026-11-05" && ok.number === 8);

const rejected =
  `<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult>` +
  `<FeCabResp><Resultado>R</Resultado></FeCabResp>` +
  `<FeDetResp><FECAEDetResponse><Resultado>R</Resultado><Observaciones><Obs><Code>10015</Code><Msg>Factura B/C: el DocNro es obligatorio para importes altos</Msg></Obs></Observaciones></FECAEDetResponse></FeDetResp>` +
  `</FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>`;
try {
  parseCaeResponse(rejected, 8);
  check("CAE rechazado tira ArcaError", false);
} catch (e) {
  check("CAE rechazado: tipo REJECTED con el código y el motivo de ARCA", e instanceof ArcaError && e.kind === "REJECTED" && e.details[0].startsWith("10015:") && e.message.includes("DocNro"), e instanceof Error ? e.message : "");
}

const notDelegated =
  `<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult><Errors><Err><Code>600</Code><Msg>ValidacionDeToken: No validaron las fechas del token GlobalSign</Msg></Err></Errors>` +
  `</FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>`;
try {
  parseCaeResponse(notDelegated, 8);
  check("Error 600 tira ArcaError", false);
} catch (e) {
  check("Error 600/601: se explica como 'no delegó el servicio'", e instanceof ArcaError && e.kind === "NOT_DELEGATED");
}

check("xmlFirst: etiqueta vacía y con prefijo", xmlFirst("<a><ns:b/></a>", "b") === "" && xmlFirst("<ns:b x='1'>hola</ns:b>", "b") === "hola");
check("xmlAll", xmlAll("<r><Err>1</Err><Errors>x</Errors><Err>2</Err></r>", "Err").join(",") === "1,2");

// --- QR ---------------------------------------------------------------------
const qr = buildQrUrl({ issuedAt: "2026-10-26", cuit: "20-12345678-6", pointOfSale: 3, cbteTipo: 11, number: 8, total: 12345.5, receiverDocType: 99, receiverDocNumber: "0", cae: "76123456789012" });
const qrJson = JSON.parse(Buffer.from(qr.split("?p=")[1], "base64").toString("utf8"));
check("QR: dirección oficial y datos", qr.startsWith("https://www.afip.gob.ar/fe/qr/?p=") && qrJson.ver === 1 && qrJson.cuit === 20123456786 && qrJson.codAut === 76123456789012 && qrJson.importe === 12345.5 && qrJson.tipoCodAut === "E" && qrJson.moneda === "PES");

// --- Líneas del comprobante ---------------------------------------------------
const opt = (name: string, price: number) => ({ id: name, orderItemId: "x", optionId: null, name, price });
const itemsOrder = {
  deliveryFee: 1500,
  total: 13500, // 2 x (8000 + 500) = 17000, + envío 1500, - descuentos 5000
  items: [
    { id: "1", orderId: "o", productId: null, productName: "Doble Cheddar", price: 8000, quantity: 2, notes: null, options: [opt("Doble", 0), opt("Bacon", 500)] },
  ],
};
// @ts-expect-error — solo los campos que usa buildInvoiceItems
const lines = buildInvoiceItems(itemsOrder);
check("Líneas: producto con adicionales sumados al precio unitario", lines[0].description === "Doble Cheddar (Doble, Bacon)" && lines[0].unitPrice === 8500 && lines[0].subtotal === 17000, JSON.stringify(lines[0]));
check("Líneas: envío y descuentos hacen que todo sume el total cobrado", lines.length === 3 && lines[1].description === "Envío" && lines[2].subtotal === -5000 && lines.reduce((s, l) => s + l.subtotal, 0) === 13500, JSON.stringify(lines.slice(1)));
// @ts-expect-error — solo los campos que usa buildInvoiceItems
const noDiff = buildInvoiceItems({ ...itemsOrder, deliveryFee: 0, total: 17000 });
check("Líneas: sin envío ni descuentos no agrega renglones", noDiff.length === 1);

// --- Ticket -------------------------------------------------------------------
const sampleInvoice: FiscalInvoiceDTO = {
  id: "i1", orderId: "o", kind: "INVOICE", mode: "TEST", cbteTipo: 11, pointOfSale: 3, number: 8, voucherNumber: "0003-00000008",
  emitterCuit: "20123456786", emitterName: "Rowlys <S.A.>", emitterAddress: "Calle 123", emitterCondition: "MONOTRIBUTO",
  emitterGrossIncome: "901-123456-7", emitterActivityStart: "2020-03-01", receiverDocType: 99, receiverDocNumber: "0", receiverName: null,
  total: 13500, items: lines, cae: "76123456789012", caeDueDate: "2026-11-05", issuedAt: "2026-10-26", issuedBy: "x", relatedId: null,
  createdAt: "2026-10-26T15:00:00Z", qrUrl: qr,
};
const html = await buildFiscalTicketHtml(sampleInvoice);
check("Ticket: factura C, número, CAE, QR y leyenda de prueba", html.includes("FACTURA C") && html.includes("0003-00000008") && html.includes("76123456789012") && html.includes("data:image/png;base64,") && html.includes("SIN VALOR FISCAL") && html.includes("CUIT 20-12345678-6") && html.includes("Monotributo"));
check("Ticket: escapa el nombre del local", html.includes("Rowlys &lt;S.A.&gt;") && !html.includes("<S.A.>"));
const prodHtml = await buildFiscalTicketHtml({ ...sampleInvoice, mode: "PRODUCTION", cbteTipo: 13, kind: "CREDIT_NOTE" });
check("Ticket: nota de crédito en producción sin leyenda de prueba", prodHtml.includes("NOTA DE CRÉDITO C") && prodHtml.includes("Cód. 013") && !prodHtml.includes("SIN VALOR FISCAL"));

// --- Conexión real con el WSAA de homologación -------------------------------
process.env.ARCA_CERT_TEST = certPem;
process.env.ARCA_KEY_TEST = keyPem;
try {
  await requestNewTicket("TEST");
  check("WSAA real: ARCA debería rechazar un certificado autofirmado", false, "lo aceptó?");
} catch (e) {
  const isArca = e instanceof ArcaError;
  const detail = isArca ? e.details.join(" | ") : String(e);
  check("WSAA real (homologación): llega y rechaza el certificado no confiable", isArca && e.kind === "AUTH" && /cert|untrusted|trust|CMS/i.test(detail), `${isArca ? e.kind : "?"}: ${detail.slice(0, 160)}`);
}

// Sin certificado cargado.
delete process.env.ARCA_CERT_TEST;
delete process.env.ARCA_KEY_TEST;
try {
  await requestNewTicket("TEST");
  check("Sin certificado tira error", false);
} catch (e) {
  check("Sin certificado: error CONFIG claro", e instanceof ArcaError && e.kind === "CONFIG", e instanceof Error ? e.message : "");
}

console.log(results.join("\n"));
console.log(failed ? `\n${failed} FALLARON` : `\n${results.length} chequeos OK`);
process.exit(failed ? 1 : 0);
