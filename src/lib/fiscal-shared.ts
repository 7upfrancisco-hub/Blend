// Factura electrónica (ARCA): tipos, validaciones y textos compartidos entre el servidor
// y las pantallas. Sin Prisma ni Node: se importa también desde el cliente.

export type FiscalTaxCondition = "MONOTRIBUTO";
export type FiscalMode = "TEST" | "PRODUCTION";
export type FiscalDocKind = "INVOICE" | "CREDIT_NOTE";

export const FISCAL_KEY = "arca" as const;

export const TAX_CONDITION_LABELS: Record<FiscalTaxCondition, string> = {
  MONOTRIBUTO: "Monotributo",
};

export const FISCAL_MODE_LABELS: Record<FiscalMode, string> = {
  TEST: "Pruebas",
  PRODUCTION: "Producción",
};

// --- Códigos de ARCA ----------------------------------------------------------

// Tipo de comprobante (tabla de ARCA). Monotributo emite siempre "C".
export const CBTE_FACTURA_C = 11;
export const CBTE_NOTA_CREDITO_C = 13;

export function cbteTipoFor(kind: FiscalDocKind, _condition: FiscalTaxCondition): number {
  return kind === "INVOICE" ? CBTE_FACTURA_C : CBTE_NOTA_CREDITO_C;
}

export const CBTE_LABELS: Record<number, { name: string; letter: string }> = {
  [CBTE_FACTURA_C]: { name: "Factura", letter: "C" },
  [CBTE_NOTA_CREDITO_C]: { name: "Nota de crédito", letter: "C" },
};

// Tipo de documento del receptor.
export const DOC_CUIT = 80;
export const DOC_DNI = 96;
export const DOC_CONSUMIDOR_FINAL = 99;

// Condición frente al IVA del receptor (obligatoria en el pedido a ARCA): 5 = consumidor final.
export const IVA_RECEPTOR_CONSUMIDOR_FINAL = 5;

// --- CUIT ---------------------------------------------------------------------

export function normalizeCuit(raw: string): string {
  return raw.replace(/\D/g, "");
}

// Dígito verificador oficial (módulo 11 con los pesos 5-4-3-2-7-6-5-4-3-2).
export function isValidCuit(raw: string): boolean {
  const cuit = normalizeCuit(raw);
  if (!/^\d{11}$/.test(cuit)) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(cuit[i]), 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 0;
  if (check === 10) return false;
  return check === Number(cuit[10]);
}

export function formatCuit(raw: string): string {
  const c = normalizeCuit(raw);
  return c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : raw;
}

// --- Montos y números ---------------------------------------------------------

// ARCA trabaja con 2 decimales. Redondeo al centavo sin errores de punto flotante.
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// "0001-00000012": punto de venta y número del comprobante, como se imprimen.
export function formatVoucherNumber(pointOfSale: number, number: number): string {
  return `${String(pointOfSale).padStart(4, "0")}-${String(number).padStart(8, "0")}`;
}

export function receiverDocLabel(docType: number): string {
  if (docType === DOC_CUIT) return "CUIT";
  if (docType === DOC_DNI) return "DNI";
  return "Consumidor Final";
}

// --- QR oficial ---------------------------------------------------------------

export interface QrInput {
  issuedAt: string; // YYYY-MM-DD
  cuit: string;
  pointOfSale: number;
  cbteTipo: number;
  number: number;
  total: number;
  receiverDocType: number;
  receiverDocNumber: string;
  cae: string;
}

// Dirección del QR que va impreso en el comprobante (especificación de ARCA: el JSON en
// base64 dentro del parámetro `p`).
export function buildQrUrl(q: QrInput): string {
  const data = {
    ver: 1,
    fecha: q.issuedAt,
    cuit: Number(normalizeCuit(q.cuit)),
    ptoVta: q.pointOfSale,
    tipoCmp: q.cbteTipo,
    nroCmp: q.number,
    importe: round2(q.total),
    moneda: "PES",
    ctz: 1,
    tipoDocRec: q.receiverDocType,
    nroDocRec: Number(q.receiverDocNumber) || 0,
    tipoCodAut: "E",
    codAut: Number(q.cae),
  };
  const json = JSON.stringify(data);
  const b64 =
    typeof Buffer !== "undefined"
      ? Buffer.from(json, "utf8").toString("base64")
      : btoa(unescape(encodeURIComponent(json)));
  return `https://www.afip.gob.ar/fe/qr/?p=${b64}`;
}

// --- DTOs ---------------------------------------------------------------------

export interface FiscalProfileDTO {
  cuit: string;
  legalName: string;
  taxCondition: FiscalTaxCondition;
  pointOfSale: number;
  businessAddress: string;
  activityStartDate: string | null; // YYYY-MM-DD
  grossIncomeNumber: string | null;
  mode: FiscalMode;
}

export interface FiscalInvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface FiscalInvoiceDTO {
  id: string;
  orderId: string | null;
  kind: FiscalDocKind;
  mode: FiscalMode;
  cbteTipo: number;
  pointOfSale: number;
  number: number;
  voucherNumber: string;
  emitterCuit: string;
  emitterName: string;
  emitterAddress: string;
  emitterCondition: FiscalTaxCondition;
  emitterGrossIncome: string | null;
  emitterActivityStart: string | null;
  receiverDocType: number;
  receiverDocNumber: string;
  receiverName: string | null;
  total: number;
  items: FiscalInvoiceItem[];
  cae: string;
  caeDueDate: string; // YYYY-MM-DD
  issuedAt: string; // YYYY-MM-DD
  issuedBy: string;
  relatedId: string | null;
  createdAt: string;
  qrUrl: string;
}

// Resumen de lo que ya tiene el pedido, para mostrar el botón correcto.
export interface OrderFiscalStatusDTO {
  invoice: FiscalInvoiceDTO | null;
  creditNote: FiscalInvoiceDTO | null;
}

export interface FiscalConfigDTO {
  profile: FiscalProfileDTO | null;
  // ¿Blend tiene cargado el certificado para ese entorno? Si no, no se puede emitir.
  certificateReady: Record<FiscalMode, boolean>;
  // A quién el local debe delegarle el servicio en ARCA: el CUIT de Blend y el alias del
  // computador fiscal (el nombre con que se generó el certificado). null si no está cargado.
  blendCuit: string | null;
  blendAlias: string | null;
}
