import crypto from "crypto";
import type { SurpriseMode, SurprisePrize } from "@/lib/loyalty-surprise-shared";

// Reglas puras de las Sorpresas de Fidelización: quién participa, en qué lugar del bloque cae
// un pedido y cómo se sortea. No toca la base: el sorteo real (src/lib/loyalty-surprise.ts) las
// usa dentro de una transacción. Solo server (usa el generador aleatorio seguro de Node).

// Generador de enteros en [0, max). En producción es criptográfico; las pruebas inyectan uno
// determinista.
export type Rng = (maxExclusive: number) => number;
export const secureRng: Rng = (max) => crypto.randomInt(max);

const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

// Día de la semana en horario de Argentina (0 = domingo).
export function arWeekday(d: Date): number {
  return new Date(d.getTime() - AR_OFFSET_MS).getUTCDay();
}

export interface EligibilityConfig {
  startsAt: Date;
  endsAt: Date | null;
  minPurchase: number;
  orderTypes: string[];
  orderDays: number[];
}

export interface EligibilityOrder {
  customerId: string | null;
  // Lo pagado en productos (total menos envío).
  amount: number;
  orderType: string;
  // Cuándo hizo el pedido el cliente: es lo que él vio al pedir.
  createdAt: Date;
}

export type Eligibility = { ok: true } | { ok: false; reason: string };

// ¿Participa este pedido? Cuenta cuándo se hizo (no cuándo se entregó): el cliente se guía por
// lo que vio al pedir.
export function isOrderEligible(c: EligibilityConfig, o: EligibilityOrder): Eligibility {
  if (!o.customerId) return { ok: false, reason: "sin cliente" };
  if (o.createdAt.getTime() < c.startsAt.getTime()) return { ok: false, reason: "pedido anterior a la sorpresa" };
  if (c.endsAt && o.createdAt.getTime() > c.endsAt.getTime()) return { ok: false, reason: "pedido posterior al fin" };
  if (o.amount <= 0 || o.amount < c.minPurchase) return { ok: false, reason: "compra mínima" };
  if (c.orderTypes.length > 0 && !c.orderTypes.includes(o.orderType)) return { ok: false, reason: "canal" };
  if (c.orderDays.length > 0 && !c.orderDays.includes(arWeekday(o.createdAt))) return { ok: false, reason: "día" };
  return { ok: true };
}

// Lugar de un pedido en su bloque. `entriesBefore` son los pedidos que ya participaron: el
// siguiente cae en el bloque floor(antes / N) (desde 0), en el lugar (antes % N) + 1.
export function locateInBlock(entriesBefore: number, n: number): { block: number; position: number } {
  return { block: Math.floor(entriesBefore / n), position: (entriesBefore % n) + 1 };
}

// Lugar ganador de un bloque nuevo, parejo entre 1 y N.
export function drawWinnerPosition(n: number, rng: Rng = secureRng): number {
  return rng(n) + 1;
}

// Resolución en milésimas de punto: 0,001% (1 en 100.000).
const CHANCE_SCALE = 100_000;

// ¿Le tocó a este pedido? `percent` en (0, 100].
export function rollChance(percent: number, rng: Rng = secureRng): boolean {
  const threshold = Math.round((percent / 100) * CHANCE_SCALE);
  return rng(CHANCE_SCALE) < threshold;
}

// Premio al azar según el peso de cada uno. Los pesos son enteros positivos.
export function pickPrize<T extends Pick<SurprisePrize, "weight">>(prizes: T[], rng: Rng = secureRng): T {
  const total = prizes.reduce((s, p) => s + p.weight, 0);
  let roll = rng(total);
  for (const p of prizes) {
    if (roll < p.weight) return p;
    roll -= p.weight;
  }
  return prizes[prizes.length - 1];
}

// Decide si el pedido es el ganador. Por bloques gana el lugar sorteado; por probabilidad,
// la tirada. Pura: el que llama pasa el lugar ganador ya sorteado.
export function isSelected(
  mode: SurpriseMode,
  opts: { position?: number; winnerPosition?: number; chancePercent?: number | null },
  rng: Rng = secureRng
): boolean {
  if (mode === "EVERY_N") return opts.position != null && opts.position === opts.winnerPosition;
  return opts.chancePercent != null && opts.chancePercent > 0 && rollChance(opts.chancePercent, rng);
}
