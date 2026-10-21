import { formatCurrency } from "@/types";
import { coinsText, coinsTextUp, isOneCoinUp } from "@/lib/coins";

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
  // De un programa (por avance) o de una Sorpresa (por sorteo): uno de los dos.
  programId: string | null;
  surpriseId: string | null;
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

// Lo de un cliente: su email (con el teléfono, es cómo se identifica), el avance en
// cada programa y sus beneficios.
export interface CustomerLoyaltyDTO {
  email: string | null;
  progress: LoyaltyProgressDTO[];
  rewards: LoyaltyRewardDTO[];
  // Movimientos recientes (solo en la ficha del panel).
  history?: import("@/lib/loyalty-panel-shared").LoyaltyHistoryItemDTO[];
}

// "$ 8.000 de descuento" / "20% de descuento". Con `asCoins` (lo que ve el cliente),
// el descuento fijo se muestra en Blend Coins: "80 coins". Los porcentajes no cambian.
export function rewardLabel(type: LoyaltyRewardType, value: number, asCoins = false): string {
  if (type === "FIXED") return asCoins ? coinsText(value) : `${formatCurrency(value)} de descuento`;
  return `${value.toLocaleString("es-AR")}% de descuento`;
}

// "$ 8.000 OFF" / "20% OFF" (versión corta para tarjetas); "80 coins" para el cliente.
export function rewardShort(type: LoyaltyRewardType, value: number, asCoins = false): string {
  if (type === "FIXED") return asCoins ? coinsText(value) : `${formatCurrency(value)} OFF`;
  return `${value.toLocaleString("es-AR")}% OFF`;
}

// Para el panel del local, que ve los dos valores: "$ 8.000 (80 coins)" / "20% OFF".
export function rewardBoth(type: LoyaltyRewardType, value: number): string {
  return type === "FIXED" ? `${formatCurrency(value)} (${coinsText(value)})` : `${value.toLocaleString("es-AR")}% OFF`;
}

// "5 compras" / "$ 100.000"
export function goalLabel(type: LoyaltyProgramType, goal: number, asCoins = false): string {
  return type === "PURCHASES"
    ? `${goal.toLocaleString("es-AR")} ${goal === 1 ? "compra" : "compras"}`
    : asCoins
      ? coinsText(goal)
      : formatCurrency(goal);
}

// "Todos los días" / "Lunes, Martes y Jueves"
export function daysLabel(enabledDays: number[]): string {
  if (enabledDays.length === 0 || enabledDays.length === 7) return "Todos los días";
  const names = [...enabledDays].sort((a, b) => a - b).map((d) => WEEKDAY_LABELS[d]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

// Programa "por monto" que premia con un descuento fijo: para el cliente se cuenta
// como coins que va ganando con cada compra (una parte de lo que gasta) hasta juntar
// los del premio. Así hay un solo tipo de coin y la explicación tiene lógica.
export function isEarnMode(p: { type: LoyaltyProgramType; rewardType: LoyaltyRewardType }): boolean {
  return p.type === "AMOUNT" && p.rewardType === "FIXED";
}

// Lo que el cliente va ganando, en pesos de premio: de lo que lleva gastado (`value`),
// la parte que corresponde sobre la meta. Nunca más que el premio.
export function earnedRewardPesos(p: { goal: number; value: number; rewardValue: number }): number {
  return Math.min(p.rewardValue, (Math.max(0, p.value) * p.rewardValue) / p.goal);
}

// "5" / "3,3": el porcentaje de cada compra que se gana en coins.
export function earnPercentText(p: { goal: number; rewardValue: number }): string {
  const pct = Math.round((p.rewardValue / p.goal) * 1000) / 10;
  return pct.toLocaleString("es-AR", { maximumFractionDigits: 1 });
}

// Cuánto le falta al cliente para el beneficio, en palabras.
export function remainingLabel(
  p: Pick<LoyaltyProgressDTO, "type" | "goal" | "value" | "rewardType" | "rewardValue">,
  asCoins = false
): string {
  // Ganando coins: "Te faltan 59,5 coins para llegar a 100 coins." (redondea hacia arriba).
  if (asCoins && isEarnMode(p)) {
    const missing = p.rewardValue - earnedRewardPesos(p);
    return `Te falta${isOneCoinUp(missing) ? "" : "n"} ${coinsTextUp(missing)} para llegar a ${coinsText(p.rewardValue)}.`;
  }
  const left = Math.max(0, p.goal - p.value);
  const coinsMode = asCoins && p.type === "AMOUNT";
  const what =
    p.type === "PURCHASES"
      ? `${Math.ceil(left)} ${Math.ceil(left) === 1 ? "compra" : "compras"}`
      : coinsMode
        ? coinsTextUp(left)
        : formatCurrency(Math.ceil(left));
  // "Te falta 1 compra" / "Te faltan 3 compras"; con coins, singular solo si es 1 coin.
  const plural = p.type === "PURCHASES" ? Math.ceil(left) !== 1 : coinsMode ? !isOneCoinUp(left) : false;
  const goal =
    asCoins && p.rewardType === "FIXED"
      ? `ganar ${coinsText(p.rewardValue)}`
      : `desbloquear ${rewardShort(p.rewardType, p.rewardValue)}`;
  return `Te falta${plural ? "n" : ""} ${what} para ${goal}.`;
}

// Lo mínimo que hace falta de un programa para explicarlo al cliente.
export interface ProgramRuleInfo {
  type: LoyaltyProgramType;
  goal: number;
  minPurchase: number;
  rewardType: LoyaltyRewardType;
  rewardValue: number;
  minRedeem: number;
  validDays: number;
  enabledDays: number[];
  repeatable?: boolean;
}

// Para el local (en pesos): "Cada compra de $ 15.000 o más suma 1. Al completar 5 compras: $ 8.000 OFF."
// Para el cliente (`asCoins`), corto y con lógica:
//   por monto con descuento fijo: "Ganás 5% de tus compras en coins. Al juntar 100 coins, los usás como descuento."
//   por compras con descuento fijo: "Cada compra suma 1. Al completar 5 compras ganás 80 coins."
export function programRuleText(p: ProgramRuleInfo, asCoins = false): string {
  if (asCoins && isEarnMode(p)) {
    return `Ganás ${earnPercentText(p)}% de tus compras en coins. Al juntar ${coinsText(p.rewardValue)}, los usás como descuento.`;
  }
  if (asCoins) {
    const reward = p.rewardType === "FIXED" ? `ganás ${coinsText(p.rewardValue)}` : `ganás ${rewardShort(p.rewardType, p.rewardValue)}`;
    return p.type === "PURCHASES"
      ? `Cada compra suma 1. Al completar ${goalLabel(p.type, p.goal)} ${reward}.`
      : `Al sumar ${coinsText(p.goal)} en compras ${reward}.`;
  }
  const min = p.minPurchase > 0 ? ` de ${formatCurrency(p.minPurchase)} o más` : "";
  const when =
    p.type === "PURCHASES"
      ? `Cada compra${min} suma 1. Al completar ${goalLabel(p.type, p.goal)}`
      : `Se suma el importe de cada compra${min}. Al acumular ${goalLabel(p.type, p.goal)}`;
  return `${when}: ${rewardShort(p.rewardType, p.rewardValue)}.`;
}

// Lo que se le aclara al cliente sobre los coins (en el panel "Mis beneficios").
export const COINS_NOTE =
  "1 coin = $ 100 de descuento. No se canjean por efectivo ni se transfieren, y vencen.";

// Para el local: "Pedido mínimo para usarlo: $ 20.000 · Dura 30 días desde que se desbloquea · Se usa Lunes y Martes"
// Para el cliente (`asCoins`), en breve: "Suman las compras de 150 coins o más · Pedido mínimo: 300 coins · Lo usás dentro de 30 días"
export function programConditionsText(p: ProgramRuleInfo, asCoins = false): string {
  const parts: string[] = [];
  const days = `${p.validDays} ${p.validDays === 1 ? "día" : "días"}`;
  if (asCoins) {
    if (p.minPurchase > 0) parts.push(`Suman las compras de ${coinsText(p.minPurchase)} o más`);
    if (p.minRedeem > 0) parts.push(`Pedido mínimo: ${coinsText(p.minRedeem)}`);
    parts.push(`Lo usás dentro de ${days}`);
    if (p.enabledDays.length > 0 && p.enabledDays.length < 7) parts.push(`Solo ${daysLabel(p.enabledDays)}`);
    return parts.join(" · ");
  }
  if (p.minRedeem > 0) parts.push(`Pedido mínimo para usarlo: ${formatCurrency(p.minRedeem)}`);
  parts.push(`Dura ${days} desde que se desbloquea`);
  if (p.enabledDays.length > 0 && p.enabledDays.length < 7) parts.push(`Se usa ${daysLabel(p.enabledDays)}`);
  return parts.join(" · ");
}

// Condiciones de un beneficio ya emitido (sin la vigencia, que tiene fecha propia).
export function rewardConditionsText(r: { minRedeem: number; enabledDays: number[] }, asCoins = false): string {
  const parts: string[] = [];
  if (r.minRedeem > 0) parts.push(`Pedido mínimo: ${asCoins ? coinsText(r.minRedeem) : formatCurrency(r.minRedeem)}`);
  if (r.enabledDays.length > 0 && r.enabledDays.length < 7) parts.push(`Solo ${daysLabel(r.enabledDays)}`);
  return parts.join(" · ");
}
