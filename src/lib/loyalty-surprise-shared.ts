import { formatCurrency } from "@/types";
import { coinsText } from "@/lib/coins";
import {
  daysLabel,
  rewardShort,
  type LoyaltyProgramStatus,
  type LoyaltyRewardState,
  type LoyaltyRewardType,
} from "@/lib/loyalty-shared";

// Tipos y textos de las Sorpresas de Fidelización que usan el panel, la carta y el
// seguimiento del pedido. Sin imports de server: se usa desde el cliente.

export type SurpriseMode = "EVERY_N" | "CHANCE";
export type SurpriseOutcome = "LOST" | "WON" | "BLOCKED";
export type SurpriseOrderType = "PICKUP" | "DELIVERY";

export const SURPRISE_MODE_LABELS: Record<SurpriseMode, string> = {
  EVERY_N: "Cada cierta cantidad de pedidos",
  CHANCE: "Por probabilidad",
};

export const SURPRISE_OUTCOME_LABELS: Record<SurpriseOutcome, string> = {
  LOST: "No ganó",
  WON: "Ganó",
  BLOCKED: "Le tocaba (tope)",
};

export const SURPRISE_ORDER_TYPE_LABELS: Record<SurpriseOrderType, string> = {
  PICKUP: "Retiro",
  DELIVERY: "Envío",
};

// Límites: son un freno a un uso desmedido, no una regla de negocio.
export const SURPRISE_MAX_PRIZES = 8;
export const SURPRISE_MAX_PER_TENANT = 10;
export const SURPRISE_MAX_BLOCK = 10_000;

export interface SurprisePrize {
  type: LoyaltyRewardType;
  value: number;
  // Peso relativo del premio entre los posibles (1 a 1000).
  weight: number;
}

// Lo que el local configura (sin lo que se calcula).
export interface SurpriseConfig {
  name: string;
  mode: SurpriseMode;
  everyN: number | null;
  chancePercent: number | null;
  minPurchase: number;
  orderTypes: SurpriseOrderType[];
  orderDays: number[];
  prizes: SurprisePrize[];
  minRedeem: number;
  validDays: number;
  enabledDays: number[];
  maxRewards: number | null;
  maxPerCustomer: number | null;
  terms: string | null;
  // Último día en que se pueden hacer pedidos que participen (YYYY-MM-DD, horario de
  // Argentina). null = sin fecha de fin.
  endsOn: string | null;
}

// Lo que ve el panel del local: la configuración con su estado y sus números.
export interface LoyaltySurpriseDTO extends SurpriseConfig {
  id: string;
  status: LoyaltyProgramStatus;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
  // Pedidos que participaron, premios emitidos (sin los anulados), premios que ya se
  // usaron y sorteos que tocaban pero no se emitieron por un tope.
  entries: number;
  won: number;
  used: number;
  blocked: number;
  // Lo que facturaron los pedidos que usaron un premio (productos) y lo que se descontó.
  salesWithBenefit: number;
  discountTotal: number;
  // Solo en modo por bloques: el bloque que está abierto.
  currentBlock: { block: number; filled: number; size: number } | null;
}

// Lo que ve el cliente en la carta: las reglas, sin cifras internas.
export interface PublicSurpriseDTO {
  id: string;
  name: string;
  mode: SurpriseMode;
  everyN: number | null;
  chancePercent: number | null;
  minPurchase: number;
  orderTypes: SurpriseOrderType[];
  orderDays: number[];
  prizes: { type: LoyaltyRewardType; value: number }[];
  minRedeem: number;
  validDays: number;
  enabledDays: number[];
  terms: string | null;
  endsAt: string | null;
}

// Una fila del libro de participaciones (panel del local).
export interface SurpriseEntryRowDTO {
  id: string;
  orderNumber: number | null;
  customerName: string;
  customerPhone: string;
  createdAt: string;
  block: number | null;
  position: number | null;
  outcome: SurpriseOutcome;
  note: string | null;
  prize: { type: LoyaltyRewardType; value: number } | null;
  rewardState: LoyaltyRewardState | null;
}

// Lo que se le cuenta al cliente de un pedido suyo: ganó o no. "Le tocaba pero había un
// tope" se muestra como no ganó.
export interface OrderSurpriseDTO {
  surpriseId: string;
  name: string;
  won: boolean;
  reward: {
    id: string;
    rewardType: LoyaltyRewardType;
    rewardValue: number;
    minRedeem: number;
    enabledDays: number[];
    expiresAt: string;
  } | null;
}

// Sorpresas en las que todavía participa un pedido (se sabe el resultado al entregarlo).
export interface OrderSurprisePendingDTO {
  surpriseId: string;
  name: string;
}

// Porcentaje legible: "10" / "2,5".
export function percentText(p: number): string {
  return p.toLocaleString("es-AR", { maximumFractionDigits: 2 });
}

// Cuánto pesa cada premio sobre el total: para mostrar "50%" junto a cada uno en el panel.
export function prizeShares(prizes: Pick<SurprisePrize, "weight">[]): number[] {
  const total = prizes.reduce((s, p) => s + p.weight, 0);
  return prizes.map((p) => (total > 0 ? (p.weight / total) * 100 : 0));
}

// Costo máximo estimado si se emiten todos los premios y cada uno vale lo mayor posible.
// null si no hay tope de premios o algún premio es un porcentaje (depende del pedido).
export function maxCostEstimate(c: Pick<SurpriseConfig, "maxRewards" | "prizes">): number | null {
  if (c.maxRewards == null || c.prizes.length === 0) return null;
  if (c.prizes.some((p) => p.type !== "FIXED")) return null;
  return c.maxRewards * Math.max(...c.prizes.map((p) => p.value));
}

type RuleInfo = Pick<
  PublicSurpriseDTO,
  "mode" | "everyN" | "chancePercent" | "minPurchase" | "orderTypes" | "orderDays" | "prizes"
>;

const money = (n: number, asCoins: boolean) => (asCoins ? coinsText(n) : formatCurrency(n));

// "Entre cada 30 pedidos, uno gana un premio sorpresa." / "Cada pedido tiene un 10% de
// chances de ganar un premio sorpresa."
export function surpriseHeadline(s: Pick<RuleInfo, "mode" | "everyN" | "chancePercent">): string {
  return s.mode === "EVERY_N"
    ? `Entre cada ${s.everyN ?? 0} pedidos, uno gana un premio sorpresa.`
    : `Cada pedido tiene un ${percentText(s.chancePercent ?? 0)}% de chances de ganar un premio sorpresa.`;
}

// Quiénes participan: "Participan los pedidos de 200 coins o más · Solo retiro · Solo lunes y martes".
export function surpriseEligibilityText(s: RuleInfo, asCoins = false): string {
  const parts: string[] = [];
  parts.push(s.minPurchase > 0 ? `Participan los pedidos de ${money(s.minPurchase, asCoins)} o más` : "Participan todos los pedidos");
  if (s.orderTypes.length === 1) parts.push(s.orderTypes[0] === "PICKUP" ? "Solo retiro" : "Solo envío");
  if (s.orderDays.length > 0 && s.orderDays.length < 7) parts.push(`Pedidos hechos: ${daysLabel(s.orderDays)}`);
  return parts.join(" · ");
}

// "Premios posibles: 80 coins, 20% OFF." (los fijos en coins para el cliente).
export function surprisePrizesText(prizes: { type: LoyaltyRewardType; value: number }[], asCoins = false): string {
  const labels = prizes.map((p) => rewardShort(p.type, p.value, asCoins));
  return `Premios posibles: ${labels.join(", ")}.`;
}

// Cuándo se sabe y cómo se usa: igual para todas.
export const SURPRISE_HOW_IT_WORKS =
  "Te enterás cuando te entregan el pedido. El premio se usa en tu próxima compra, nunca en el pedido que participa.";

// Condiciones del premio ya ganado, para el panel del local (en pesos).
export function surpriseRedeemText(s: Pick<SurpriseConfig, "minRedeem" | "validDays" | "enabledDays">): string {
  const parts: string[] = [];
  if (s.minRedeem > 0) parts.push(`Pedido mínimo para usarlo: ${formatCurrency(s.minRedeem)}`);
  parts.push(`Dura ${s.validDays} ${s.validDays === 1 ? "día" : "días"} desde que se gana`);
  if (s.enabledDays.length > 0 && s.enabledDays.length < 7) parts.push(`Se usa ${daysLabel(s.enabledDays)}`);
  return parts.join(" · ");
}
