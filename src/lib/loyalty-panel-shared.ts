import type {
  LoyaltyProgramType,
  LoyaltyRewardState,
  LoyaltyRewardType,
} from "@/lib/loyalty-shared";

// Tipos y textos del panel de Fidelización del local (Fase 35). Sin imports de
// server: se usa desde el cliente.

export interface LoyaltySummaryDTO {
  // Clientes con avance en algún programa.
  customers: number;
  // Beneficios emitidos (sin contar los anulados) y utilizados.
  issued: number;
  used: number;
  // utilizados / emitidos (null si todavía no se emitió ninguno).
  redemptionRate: number | null;
  // Lo que vendieron los pedidos que usaron un beneficio (en productos, con el
  // descuento aplicado) y cuánto se descontó en total.
  salesWithBenefit: number;
  discountTotal: number;
}

export interface LoyaltyClientRowDTO {
  id: string;
  name: string;
  phone: string;
  orders: number;
  spent: number;
  avgTicket: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  availableRewards: number;
  progress: {
    programName: string;
    type: LoyaltyProgramType;
    goal: number;
    value: number;
    completed: boolean;
  }[];
}

export interface LoyaltyRewardRowDTO {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  programName: string;
  // Viene de una Sorpresa (por sorteo) y no de un programa.
  isSurprise: boolean;
  rewardType: LoyaltyRewardType;
  rewardValue: number;
  issuedAt: string;
  expiresAt: string;
  state: LoyaltyRewardState;
  usedAt: string | null;
  usedOrderNumber: number | null;
  discountAmount: number | null;
  saleAmount: number | null;
}

export interface LoyaltyRewardsPageDTO {
  rows: LoyaltyRewardRowDTO[];
  total: number;
  page: number;
  pageSize: number;
}

export type LoyaltyTransactionKind = "EARN" | "REVERSAL" | "ISSUE" | "REDEEM" | "RELEASE" | "CANCEL";

export interface LoyaltyHistoryItemDTO {
  id: string;
  type: LoyaltyTransactionKind;
  amount: number;
  note: string | null;
  programName: string | null;
  orderNumber: number | null;
  createdAt: string;
}

export const LOYALTY_TRANSACTION_LABELS: Record<LoyaltyTransactionKind, string> = {
  EARN: "Suma de progreso",
  REVERSAL: "Progreso anulado",
  ISSUE: "Beneficio desbloqueado",
  REDEEM: "Beneficio usado",
  RELEASE: "Beneficio devuelto (pedido cancelado)",
  CANCEL: "Beneficio anulado",
};

// Ficha de un cliente en el panel: lo de `CustomerLoyaltyDTO` más sus movimientos.
export type { LoyaltyRewardState };

// Teléfono normalizado (549 + 10 dígitos) en algo legible: "11 5550-9001". El código
// de área de Buenos Aires tiene 2 dígitos; el resto del país casi siempre 3.
export function prettyPhone(phone: string): string {
  const m = phone.match(/^549(\d{10})$/);
  if (!m) return phone;
  const rest = m[1];
  const area = rest.startsWith("11") ? 2 : 3;
  const local = rest.slice(area);
  return `${rest.slice(0, area)} ${local.slice(0, -4)}-${local.slice(-4)}`;
}
