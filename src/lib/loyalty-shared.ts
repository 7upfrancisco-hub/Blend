import { formatCurrency } from "@/types";

// Tipos y textos de Fidelización (Fase 35) que usan el panel, la carta y el
// checkout. Sin imports de server: se usa desde el cliente.

export type LoyaltyProgramType = "PURCHASES" | "AMOUNT";
export type LoyaltyRewardType = "FIXED" | "PERCENT";
export type LoyaltyProgramStatus = "ACTIVE" | "PAUSED" | "FINISHED";
// El estado "Vencido" no se guarda: un beneficio disponible cuya fecha ya pasó
// se muestra como vencido.
export type LoyaltyRewardState = "AVAILABLE" | "USED" | "EXPIRED" | "CANCELLED";

export const LOYALTY_PROGRAM_TYPE_LABELS: Record<LoyaltyProgramType, string> = {
  PURCHASES: "Por cantidad de compras",
  AMOUNT: "Por monto acumulado",
};

export const LOYALTY_PROGRAM_STATUS_LABELS: Record<LoyaltyProgramStatus, string> = {
  ACTIVE: "Activo",
  PAUSED: "Pausado",
  FINISHED: "Finalizado",
};

export const LOYALTY_REWARD_STATE_LABELS: Record<LoyaltyRewardState, string> = {
  AVAILABLE: "Disponible",
  USED: "Utilizado",
  EXPIRED: "Vencido",
  CANCELLED: "Anulado",
};

// 0 = domingo ... 6 = sábado (así lo devuelve getUTCDay()).
export const WEEKDAY_LABELS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export interface LoyaltyProgramDTO {
  id: string;
  name: string;
  type: LoyaltyProgramType;
  goal: number;
  minPurchase: number;
  rewardType: LoyaltyRewardType;
  rewardValue: number;
  minRedeem: number;
  validDays: number;
  enabledDays: number[];
  repeatable: boolean;
  status: LoyaltyProgramStatus;
  startsAt: string;
  createdAt: string;
  // Clientes con avance en el programa, beneficios emitidos y usados.
  customers: number;
  issued: number;
  used: number;
}

export interface LoyaltyRewardDTO {
  id: string;
  programId: string;
  programName: string;
  rewardType: LoyaltyRewardType;
  rewardValue: number;
  minRedeem: number;
  enabledDays: number[];
  issuedAt: string;
  expiresAt: string;
  state: LoyaltyRewardState;
  usedAt: string | null;
  discountAmount: number | null;
  cancelReason: string | null;
}

export interface LoyaltyProgressDTO {
  programId: string;
  programName: string;
  type: LoyaltyProgramType;
  goal: number;
  // Avance del ciclo en curso (compras o $).
  value: number;
  cycle: number;
  completed: boolean;
  rewardType: LoyaltyRewardType;
  rewardValue: number;
  minRedeem: number;
  status: LoyaltyProgramStatus;
}

// Lo de un cliente: su código, el avance en cada programa y sus beneficios.
export interface CustomerLoyaltyDTO {
  code: string | null;
  progress: LoyaltyProgressDTO[];
  rewards: LoyaltyRewardDTO[];
}

// "$ 8.000 de descuento" / "20% de descuento"
export function rewardLabel(type: LoyaltyRewardType, value: number): string {
  return type === "FIXED"
    ? `${formatCurrency(value)} de descuento`
    : `${value.toLocaleString("es-AR")}% de descuento`;
}

// "$ 8.000 OFF" / "20% OFF" (versión corta para tarjetas)
export function rewardShort(type: LoyaltyRewardType, value: number): string {
  return type === "FIXED" ? `${formatCurrency(value)} OFF` : `${value.toLocaleString("es-AR")}% OFF`;
}

// "5 compras" / "$ 100.000"
export function goalLabel(type: LoyaltyProgramType, goal: number): string {
  return type === "PURCHASES"
    ? `${goal.toLocaleString("es-AR")} ${goal === 1 ? "compra" : "compras"}`
    : formatCurrency(goal);
}

// "Todos los días" / "Lunes, Martes y Jueves"
export function daysLabel(enabledDays: number[]): string {
  if (enabledDays.length === 0 || enabledDays.length === 7) return "Todos los días";
  const names = [...enabledDays].sort((a, b) => a - b).map((d) => WEEKDAY_LABELS[d]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

// Cuánto le falta al cliente para el beneficio, en palabras.
export function remainingLabel(p: Pick<LoyaltyProgressDTO, "type" | "goal" | "value" | "rewardType" | "rewardValue">): string {
  const left = Math.max(0, p.goal - p.value);
  const what =
    p.type === "PURCHASES"
      ? `${Math.ceil(left)} ${Math.ceil(left) === 1 ? "compra" : "compras"}`
      : formatCurrency(Math.ceil(left));
  return `Te falta${p.type === "PURCHASES" && Math.ceil(left) !== 1 ? "n" : ""} ${what} para desbloquear ${rewardShort(p.rewardType, p.rewardValue)}.`;
}
