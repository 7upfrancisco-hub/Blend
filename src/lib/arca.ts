import https from "node:https";
import forge from "node-forge";
import { prisma } from "@/lib/prisma";
import { round2, type FiscalMode } from "@/lib/fiscal-shared";

// Cliente de los web services de ARCA (ex AFIP). Solo server.
//
//  - WSAA: autenticación. Se firma un pedido con el certificado de Blend y ARCA devuelve un
//    token y una firma válidos 12 horas (se guardan en la base: ARCA no entrega uno nuevo
//    mientras el anterior siga vigente).
//  - WSFEv1: factura electrónica (último número, pedir CAE, consultar un comprobante).
//
// Blend usa UN solo certificado. Cada local le delega el servicio `wsfe` a Blend desde su
// clave fiscal y cada pedido a ARCA lleva el CUIT del local como "CUIT representada".

const SERVICE = "wsfe";
const FEV1_NS = "http://ar.gov.afip.dif.FEV1/";
const REQUEST_TIMEOUT_MS = 30_000;
// Si al token le queda menos que esto, se pide uno nuevo.
const TOKEN_MIN_REMAINING_MS = 10 * 60 * 1000;

// Las direcciones se pueden pisar por variable de entorno por si ARCA las cambia.
function urls(mode: FiscalMode) {
  return mode === "PRODUCTION"
    ? {
        wsaa: process.env.ARCA_WSAA_URL_PROD || "https://wsaa.afip.gov.ar/ws/services/LoginCms",
        wsfe: process.env.ARCA_WSFE_URL_PROD || "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
      }
    : {
        wsaa: process.env.ARCA_WSAA_URL_TEST || "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
        wsfe: process.env.ARCA_WSFE_URL_TEST || "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
      };
}

// --- Errores ------------------------------------------------------------------

export type ArcaErrorKind =
  | "CONFIG" // falta el certificado de Blend
  | "NOT_DELEGATED" // el local no le delegó el servicio a Blend
  | "AUTH" // ARCA rechazó la autenticación
  | "NETWORK" // ARCA no respondió
  | "REJECTED" // ARCA rechazó el comprobante
  | "UNKNOWN";

export class ArcaError extends Error {
  constructor(
    message: string,
    public kind: ArcaErrorKind,
    public details: string[] = []
  ) {
    super(message);
    this.name = "ArcaError";
  }
}

// --- Certificado de Blend -----------------------------------------------------

// Acepta el PEM tal cual, con los saltos de línea escritos como "\n", o todo en base64.
function readPemEnv(name: string): string | null {
  let raw = process.env[name]?.trim();
  if (!raw) return null;
  raw = raw.replace(/^["']|["']$/g, "");
  if (!raw.includes("-----BEGIN")) {
    try {
      raw = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      return null;
    }
  }
  raw = raw.replace(/\\n/g, "\n");
  return raw.includes("-----BEGIN") ? raw : null;
}

function credentials(mode: FiscalMode): { cert: string; key: string } | null {
  const suffix = mode === "PRODUCTION" ? "PROD" : "TEST";
  const cert = readPemEnv(`ARCA_CERT_${suffix}`);
  const key = readPemEnv(`ARCA_KEY_${suffix}`);
  return cert && key ? { cert, key } : null;
}

export function arcaCertificateReady(mode: FiscalMode): boolean {
  return credentials(mode) !== null;
}

// Datos de Blend que el local necesita para delegarle el servicio en ARCA.
export function blendRepresentative(): { cuit: string | null; alias: string | null } {
  return {
    cuit: process.env.ARCA_REPRESENTATIVE_CUIT?.replace(/\D/g, "") || null,
    alias: process.env.ARCA_CERT_ALIAS?.trim() || null,
  };
}

// --- Fechas en horario de Argentina (sin horario de verano: UTC-3 todo el año) ----

const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

function arParts(d: Date): { y: string; m: string; d: string; time: string } {
  const iso = new Date(d.getTime() - AR_OFFSET_MS).toISOString();
  return { y: iso.slice(0, 4), m: iso.slice(5, 7), d: iso.slice(8, 10), time: iso.slice(11, 19) };
}

// "YYYYMMDD" como lo pide ARCA.
export function arDateCompact(d: Date): string {
  const p = arParts(d);
  return `${p.y}${p.m}${p.d}`;
}

// "YYYY-MM-DD" del día de Argentina.
export function arDateIso(d: Date): string {
  const p = arParts(d);
  return `${p.y}-${p.m}-${p.d}`;
}

function arDateTime(d: Date): string {
  const p = arParts(d);
  return `${p.y}-${p.m}-${p.d}T${p.time}-03:00`;
}

// "20261026" -> Date (mediodía de Argentina, para que no cambie de día al mostrarlo).
export function parseCompactDate(s: string): Date {
  return new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T12:00:00-03:00`);
}

// --- XML mínimo ---------------------------------------------------------------

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// Contenido de la primera etiqueta con ese nombre (con o sin prefijo de namespace).
export function xmlFirst(xml: string, name: string): string | null {
  const re = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`);
  const m = re.exec(xml);
  return m ? (m[1] ?? "") : null;
}

export function xmlAll(xml: string, name: string): string[] {
  const re = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

interface CodeMsg {
  code: string;
  msg: string;
}

function codeMsgs(xml: string, wrapper: string, item: string): CodeMsg[] {
  const block = xmlFirst(xml, wrapper);
  if (!block) return [];
  return xmlAll(block, item).map((e) => ({
    code: unescapeXml(xmlFirst(e, "Code") ?? "").trim(),
    msg: unescapeXml(xmlFirst(e, "Msg") ?? "").trim(),
  }));
}

// --- Transporte ---------------------------------------------------------------

// Los servidores de ARCA usan un intercambio de claves (DH) más chico de lo que OpenSSL 3
// acepta por defecto; se baja el nivel de seguridad SOLO para estas conexiones.
const agent = new https.Agent({ keepAlive: false, ciphers: "DEFAULT@SECLEVEL=1" });

function postSoap(url: string, action: string, body: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        agent,
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: "POST",
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          "Content-Length": Buffer.byteLength(body),
          SOAPAction: `"${action}"`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") })
        );
      }
    );
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function callSoap(url: string, action: string, body: string) {
  try {
    return await postSoap(url, action, body);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new ArcaError(
      "ARCA no respondió. Probá de nuevo en unos minutos.",
      "NETWORK",
      [`${action}: ${why}`]
    );
  }
}

function soapFault(xml: string): string | null {
  const fault = xmlFirst(xml, "faultstring");
  return fault === null ? null : unescapeXml(fault).trim();
}

// --- WSAA: autenticación ------------------------------------------------------

// Pedido de acceso. `generationTime` va 10 minutos atrás por si el reloj del servidor
// adelanta (ARCA rechaza fechas futuras).
export function buildLoginTicketRequest(now: Date): string {
  const gen = new Date(now.getTime() - 10 * 60 * 1000);
  const exp = new Date(now.getTime() + 10 * 60 * 1000);
  return (
    `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header>` +
    `<uniqueId>${Math.floor(now.getTime() / 1000)}</uniqueId>` +
    `<generationTime>${arDateTime(gen)}</generationTime>` +
    `<expirationTime>${arDateTime(exp)}</expirationTime></header>` +
    `<service>${SERVICE}</service></loginTicketRequest>`
  );
}

// Firma CMS/PKCS#7 (SHA-256, contenido incluido) en base64, como pide WSAA. En JavaScript
// puro para que ande en Vercel sin tener openssl.
export function signCms(content: string, certPem: string, keyPem: string): string {
  const cert = forge.pki.certificateFromPem(certPem);
  const key = forge.pki.privateKeyFromPem(keyPem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(content, "utf8");
  p7.addCertificate(cert);
  p7.addSigner({
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { type: forge.pki.oids.signingTime, value: new Date() as any },
    ],
  });
  p7.sign();
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
}

export function parseLoginResponse(
  soapXml: string
): { token: string; sign: string; expiresAt: Date } {
  const fault = soapFault(soapXml);
  if (fault !== null) {
    // ARCA pone "coe.alreadyAuthenticated" en el código del error y no en el texto.
    const code = unescapeXml(xmlFirst(soapXml, "faultcode") ?? "").trim();
    if (/alreadyAuthenticated/i.test(`${code} ${fault}`)) {
      throw new ArcaError(fault, "AUTH", ["alreadyAuthenticated"]);
    }
    throw new ArcaError("ARCA no aceptó el certificado de Blend.", "AUTH", [fault]);
  }
  const ret = xmlFirst(soapXml, "loginCmsReturn");
  if (!ret) throw new ArcaError("Respuesta inesperada de ARCA al autenticar.", "UNKNOWN", [soapXml.slice(0, 300)]);
  const inner = unescapeXml(ret);
  const token = xmlFirst(inner, "token");
  const sign = xmlFirst(inner, "sign");
  const exp = xmlFirst(inner, "expirationTime");
  if (!token || !sign || !exp) {
    throw new ArcaError("Respuesta inesperada de ARCA al autenticar.", "UNKNOWN", [inner.slice(0, 300)]);
  }
  return { token: token.trim(), sign: sign.trim(), expiresAt: new Date(exp.trim()) };
}

export async function requestNewTicket(mode: FiscalMode) {
  const creds = credentials(mode);
  if (!creds) {
    throw new ArcaError(
      `Blend todavía no tiene cargado el certificado de ARCA para el entorno de ${
        mode === "PRODUCTION" ? "producción" : "pruebas"
      }.`,
      "CONFIG"
    );
  }
  let cms: string;
  try {
    cms = signCms(buildLoginTicketRequest(new Date()), creds.cert, creds.key);
  } catch (err) {
    throw new ArcaError(
      "No se pudo firmar con el certificado de Blend. Revisá que el certificado y la clave sean un par válido.",
      "CONFIG",
      [err instanceof Error ? err.message : String(err)]
    );
  }
  const envelope =
    `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ` +
    `xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Body><wsaa:loginCms>` +
    `<wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;
  const res = await callSoap(urls(mode).wsaa, "", envelope);
  return parseLoginResponse(res.body);
}

export interface AccessTicket {
  token: string;
  sign: string;
}

// Token vigente: el guardado si todavía sirve, y si no uno nuevo.
export async function getAccessTicket(mode: FiscalMode): Promise<AccessTicket> {
  const where = { mode_service: { mode, service: SERVICE } };
  const usable = (row: { expiresAt: Date } | null) =>
    !!row && row.expiresAt.getTime() - Date.now() > TOKEN_MIN_REMAINING_MS;

  const cached = await prisma.arcaAuthToken.findUnique({ where });
  if (cached && usable(cached)) return { token: cached.token, sign: cached.sign };

  try {
    const t = await requestNewTicket(mode);
    await prisma.arcaAuthToken.upsert({
      where,
      create: { mode, service: SERVICE, token: t.token, sign: t.sign, expiresAt: t.expiresAt },
      update: { token: t.token, sign: t.sign, expiresAt: t.expiresAt },
    });
    return { token: t.token, sign: t.sign };
  } catch (err) {
    // Otra ejecución pidió el token en el mismo momento: ARCA no da dos, así que se espera
    // a que lo guarde y se usa ese.
    if (err instanceof ArcaError && err.details.includes("alreadyAuthenticated")) {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const again = await prisma.arcaAuthToken.findUnique({ where });
        if (again && again.expiresAt.getTime() - Date.now() > 60_000) {
          return { token: again.token, sign: again.sign };
        }
      }
      throw new ArcaError(
        "ARCA todavía está procesando otra autenticación. Probá de nuevo en un minuto.",
        "AUTH",
        err.details
      );
    }
    throw err;
  }
}

// --- WSFEv1: factura electrónica ----------------------------------------------

function wsfeEnvelope(method: string, inner: string): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" ` +
    `xmlns:ar="${FEV1_NS}"><soap:Body><ar:${method}>${inner}</ar:${method}></soap:Body></soap:Envelope>`
  );
}

function authXml(t: AccessTicket, cuit: string): string {
  return (
    `<ar:Auth><ar:Token>${escapeXml(t.token)}</ar:Token><ar:Sign>${escapeXml(t.sign)}</ar:Sign>` +
    `<ar:Cuit>${escapeXml(cuit)}</ar:Cuit></ar:Auth>`
  );
}

// Errores de ARCA que conviene explicarle al dueño del local con palabras propias.
function explainErrors(errs: CodeMsg[]): { message: string; kind: ArcaErrorKind } {
  const joined = errs.map((e) => `${e.code}: ${e.msg}`).join(" | ");
  if (errs.some((e) => e.code === "600" || e.code === "601" || /CUIT representada/i.test(e.msg))) {
    return {
      kind: "NOT_DELEGATED",
      message:
        "Este CUIT todavía no le delegó a Blend el servicio de factura electrónica en ARCA. Seguí los pasos de la pantalla de Factura electrónica.",
    };
  }
  if (errs.some((e) => /no autorizado|no tiene permiso/i.test(e.msg))) {
    return {
      kind: "NOT_DELEGATED",
      message: "ARCA no autorizó a Blend a facturar por este CUIT. Revisá la delegación del servicio en ARCA.",
    };
  }
  return { kind: "REJECTED", message: `ARCA rechazó el pedido: ${joined || "sin detalle"}` };
}

function throwIfFault(res: { body: string }) {
  const fault = soapFault(res.body);
  if (fault !== null) {
    throw new ArcaError("ARCA devolvió un error al procesar el pedido.", "UNKNOWN", [fault]);
  }
}

// Último número autorizado para ese punto de venta y tipo de comprobante (0 si no hay).
export async function getLastAuthorized(
  mode: FiscalMode,
  cuit: string,
  pointOfSale: number,
  cbteTipo: number,
  given?: AccessTicket
): Promise<number> {
  const ticket = given ?? (await getAccessTicket(mode));
  const body = wsfeEnvelope(
    "FECompUltimoAutorizado",
    `${authXml(ticket, cuit)}<ar:PtoVta>${pointOfSale}</ar:PtoVta><ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`
  );
  const res = await callSoap(urls(mode).wsfe, `${FEV1_NS}FECompUltimoAutorizado`, body);
  throwIfFault(res);
  const errs = codeMsgs(res.body, "Errors", "Err");
  if (errs.length) {
    const e = explainErrors(errs);
    throw new ArcaError(e.message, e.kind, errs.map((x) => `${x.code}: ${x.msg}`));
  }
  const n = Number(xmlFirst(res.body, "CbteNro"));
  if (!Number.isFinite(n)) {
    throw new ArcaError("Respuesta inesperada de ARCA al consultar el último número.", "UNKNOWN", [res.body.slice(0, 300)]);
  }
  return n;
}

export interface AssociatedVoucher {
  cbteTipo: number;
  pointOfSale: number;
  number: number;
  cuit: string;
  date: Date;
}

export interface CaeRequest {
  pointOfSale: number;
  cbteTipo: number;
  number: number;
  date: Date;
  total: number;
  receiverDocType: number;
  receiverDocNumber: string;
  // Condición frente al IVA del receptor (5 = consumidor final).
  receiverIvaCondition: number;
  // Solo notas de crédito: la factura que se anula.
  associated?: AssociatedVoucher;
}

export interface CaeResult {
  cae: string;
  caeDueDate: Date;
  number: number;
  observations: string[];
}

// Cuerpo de FECAESolicitar. El orden de los campos importa (lo valida el WSDL).
export function buildCaeRequestXml(t: AccessTicket, cuit: string, r: CaeRequest): string {
  const total = round2(r.total).toFixed(2);
  const assoc = r.associated
    ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${r.associated.cbteTipo}</ar:Tipo>` +
      `<ar:PtoVta>${r.associated.pointOfSale}</ar:PtoVta><ar:Nro>${r.associated.number}</ar:Nro>` +
      `<ar:Cuit>${escapeXml(r.associated.cuit)}</ar:Cuit>` +
      `<ar:CbteFch>${arDateCompact(r.associated.date)}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>`
    : "";
  return wsfeEnvelope(
    "FECAESolicitar",
    `${authXml(t, cuit)}<ar:FeCAEReq>` +
      `<ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${r.pointOfSale}</ar:PtoVta><ar:CbteTipo>${r.cbteTipo}</ar:CbteTipo></ar:FeCabReq>` +
      `<ar:FeDetReq><ar:FECAEDetRequest>` +
      `<ar:Concepto>1</ar:Concepto>` +
      `<ar:DocTipo>${r.receiverDocType}</ar:DocTipo><ar:DocNro>${escapeXml(r.receiverDocNumber)}</ar:DocNro>` +
      `<ar:CbteDesde>${r.number}</ar:CbteDesde><ar:CbteHasta>${r.number}</ar:CbteHasta>` +
      `<ar:CbteFch>${arDateCompact(r.date)}</ar:CbteFch>` +
      `<ar:ImpTotal>${total}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc><ar:ImpNeto>${total}</ar:ImpNeto>` +
      `<ar:ImpOpEx>0.00</ar:ImpOpEx><ar:ImpTrib>0.00</ar:ImpTrib><ar:ImpIVA>0.00</ar:ImpIVA>` +
      `<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz>` +
      `<ar:CondicionIVAReceptorId>${r.receiverIvaCondition}</ar:CondicionIVAReceptorId>` +
      `${assoc}</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq>`
  );
}

export function parseCaeResponse(xml: string, number: number): CaeResult {
  const errs = codeMsgs(xml, "Errors", "Err");
  const obs = codeMsgs(xml, "Observaciones", "Obs");
  const resultado = xmlFirst(xml, "Resultado")?.trim();
  const cae = xmlFirst(xml, "CAE")?.trim();
  const due = xmlFirst(xml, "CAEFchVto")?.trim();

  if (resultado === "A" && cae && due) {
    return {
      cae,
      caeDueDate: parseCompactDate(due),
      number,
      observations: obs.map((o) => `${o.code}: ${o.msg}`),
    };
  }
  const all = [...errs, ...obs];
  const e = explainErrors(all);
  throw new ArcaError(e.message, e.kind, all.map((x) => `${x.code}: ${x.msg}`));
}

// Pide el CAE de un comprobante. Si ARCA lo rechaza o no responde tira ArcaError.
// `given`: un token ya obtenido. Dentro de una transacción hay que pasarlo: pedirlo acá usaría otra
// conexión a la base y, con varias emisiones a la vez, el pool de conexiones se traba.
export async function requestCae(
  mode: FiscalMode,
  cuit: string,
  r: CaeRequest,
  given?: AccessTicket
): Promise<CaeResult> {
  const ticket = given ?? (await getAccessTicket(mode));
  const res = await callSoap(
    urls(mode).wsfe,
    `${FEV1_NS}FECAESolicitar`,
    buildCaeRequestXml(ticket, cuit, r)
  );
  throwIfFault(res);
  return parseCaeResponse(res.body, r.number);
}

export interface ConsultedVoucher {
  cae: string;
  caeDueDate: Date;
  date: Date;
  total: number;
  receiverDocType: number;
  receiverDocNumber: string;
}

// Datos de un comprobante ya emitido, o null si ARCA no lo tiene. Sirve para recuperar un
// comprobante que ARCA autorizó pero que no llegó a guardarse acá (corte entre medio).
export async function consultVoucher(
  mode: FiscalMode,
  cuit: string,
  pointOfSale: number,
  cbteTipo: number,
  number: number,
  given?: AccessTicket
): Promise<ConsultedVoucher | null> {
  const ticket = given ?? (await getAccessTicket(mode));
  const body = wsfeEnvelope(
    "FECompConsultar",
    `${authXml(ticket, cuit)}<ar:FeCompConsReq><ar:CbteTipo>${cbteTipo}</ar:CbteTipo>` +
      `<ar:CbteNro>${number}</ar:CbteNro><ar:PtoVta>${pointOfSale}</ar:PtoVta></ar:FeCompConsReq>`
  );
  const res = await callSoap(urls(mode).wsfe, `${FEV1_NS}FECompConsultar`, body);
  throwIfFault(res);
  const errs = codeMsgs(res.body, "Errors", "Err");
  // 602 = "no existe el comprobante": no es un error, es un "no está".
  if (errs.length && errs.every((e) => e.code === "602")) return null;
  if (errs.length) {
    const e = explainErrors(errs);
    throw new ArcaError(e.message, e.kind, errs.map((x) => `${x.code}: ${x.msg}`));
  }
  const cae = xmlFirst(res.body, "CodAutorizacion")?.trim();
  const due = xmlFirst(res.body, "FchVto")?.trim();
  const fch = xmlFirst(res.body, "CbteFch")?.trim();
  if (!cae || !due || !fch) return null;
  return {
    cae,
    caeDueDate: parseCompactDate(due),
    date: parseCompactDate(fch),
    total: Number(xmlFirst(res.body, "ImpTotal")) || 0,
    receiverDocType: Number(xmlFirst(res.body, "DocTipo")) || 99,
    receiverDocNumber: xmlFirst(res.body, "DocNro")?.trim() ?? "0",
  };
}
