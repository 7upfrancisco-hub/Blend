// Tipos y textos de facturación (Fase 33) que usan los dos paneles — el de
// super-admin y el del local. Sin imports de server: se usa desde el cliente.

export type InvoiceStatus = "PENDING" | "PAID";
export type InvoicePaymentMethod = "BANK_TRANSFER" | "CASH" | "MP" | "OTHER";

// Línea de una factura distinta del plan (una integración paga del mes).
export interface InvoiceLineDTO {
  description: string;
  amount: number;
}

export interface InvoiceDTO {
  id: string;
  number: number;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  period: string;
  orderCount: number;
  planName: string;
  planMaxOrders: number | null;
  // Abono del plan (el total menos las líneas) y las integraciones del mes.
  planAmount: number;
  lines: InvoiceLineDTO[];
  total: number;
  status: InvoiceStatus;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  paymentMethod: InvoicePaymentMethod | null;
  paymentNote: string | null;
}

// Un plan de la escala: abono mensual fijo hasta `maxOrders` pedidos del mes
// (null = sin límite, siempre el último).
export interface TierDTO {
  name: string;
  maxOrders: number | null;
  price: number;
}

export const INVOICE_PAYMENT_METHOD_LABELS: Record<InvoicePaymentMethod, string> = {
  BANK_TRANSFER: "Transferencia",
  CASH: "Efectivo",
  MP: "Mercado Pago",
  OTHER: "Otro",
};

const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

// "2026-09" -> "Septiembre 2026"
export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function invoiceNumberLabel(n: number): string {
  return `N° ${String(n).padStart(6, "0")}`;
}

export function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

// Vencida = pendiente y ya pasó la fecha de vencimiento.
export function isOverdue(inv: Pick<InvoiceDTO, "status" | "dueAt">): boolean {
  return inv.status === "PENDING" && new Date(inv.dueAt) < new Date();
}

function num(n: number): string {
  return n.toLocaleString("es-AR");
}

// Rango de pedidos que cubre un plan, según el tope del anterior:
// "Hasta 200 pedidos/mes", "201 a 450 pedidos/mes", "Más de 2.000 pedidos/mes".
export function planRangeLabel(tiers: TierDTO[], i: number): string {
  const max = tiers[i].maxOrders;
  const prevMax = i > 0 ? tiers[i - 1].maxOrders : null;
  if (max === null) {
    return prevMax === null
      ? "Sin límite de pedidos"
      : `Más de ${num(prevMax)} pedidos/mes`;
  }
  if (prevMax === null) return `Hasta ${num(max)} pedidos/mes`;
  return `${num(prevMax + 1)} a ${num(max)} pedidos/mes`;
}

// Para una factura, que solo guarda el tope del plan aplicado.
export function planLimitLabel(maxOrders: number | null): string {
  return maxOrders === null
    ? "Sin límite de pedidos"
    : `Hasta ${num(maxOrders)} pedidos/mes`;
}

// Estado de facturación de un local según `billingStartsAt`: sin
// facturación (null), prueba gratuita (fecha futura: "hasta" es el día
// anterior al que arranca a cobrarse) o facturando.
export type BillingState =
  | { kind: "off" }
  | { kind: "trial"; until: string }
  | { kind: "active"; since: string };

export function billingState(billingStartsAt: string | null): BillingState {
  if (!billingStartsAt) return { kind: "off" };
  const start = new Date(billingStartsAt);
  if (start > new Date()) {
    return { kind: "trial", until: new Date(start.getTime() - 1).toISOString() };
  }
  return { kind: "active", since: billingStartsAt };
}

// Respuesta de GET /api/admin/billing ("Mis facturas" del local).
export interface MyBillingDTO {
  // Nombre del local en Blend: va en el mensaje de WhatsApp con el comprobante de pago.
  tenantName: string;
  active: boolean;
  billingStartsAt: string | null;
  balanceDue: number;
  pendingCount: number;
  currentPeriod: string;
  current: {
    orderCount: number;
    planName: string;
    planMaxOrders: number | null;
    // Integraciones pagas del mes y total = plan + ellas.
    lines: InvoiceLineDTO[];
    total: number;
  } | null;
  nextInvoiceAt: string | null;
  tiers: TierDTO[];
  paymentInfo: string | null;
  invoices: InvoiceDTO[];
}

// Un pedido del detalle de una factura (informe PDF).
export interface BillableOrderDTO {
  number: number;
  createdAt: string;
  orderType: "PICKUP" | "DELIVERY";
  customer: string;
  total: number;
}
