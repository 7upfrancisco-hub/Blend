// Tipos y textos de facturación (Fase 33) que usan los dos paneles — el de
// super-admin y el del local. Sin imports de server: se usa desde el cliente.

export type InvoiceStatus = "PENDING" | "PAID";
export type InvoicePaymentMethod = "BANK_TRANSFER" | "CASH" | "MP" | "OTHER";

export interface InvoiceDTO {
  id: string;
  number: number;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  period: string;
  orderCount: number;
  tierMinOrders: number;
  pricePerOrder: number;
  total: number;
  status: InvoiceStatus;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  paymentMethod: InvoicePaymentMethod | null;
  paymentNote: string | null;
}

export interface TierDTO {
  minOrders: number;
  pricePerOrder: number;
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

// Texto del tramo, para tablas y PDF: "Desde 301 pedidos" / "Hasta 300 pedidos".
export function tierRangeLabel(tiers: TierDTO[], i: number): string {
  const from = tiers[i].minOrders;
  const next = tiers[i + 1];
  if (!next) return from === 0 ? "Cualquier cantidad" : `${from} o más pedidos`;
  return `${from} a ${next.minOrders - 1} pedidos`;
}

// Respuesta de GET /api/admin/billing ("Mis facturas" del local).
export interface MyBillingDTO {
  active: boolean;
  balanceDue: number;
  pendingCount: number;
  currentPeriod: string;
  current: {
    orderCount: number;
    tierMinOrders: number;
    pricePerOrder: number;
    total: number;
  } | null;
  nextInvoiceAt: string | null;
  tiers: TierDTO[];
  paymentInfo: string | null;
  invoices: InvoiceDTO[];
}
