import { coinsText, coinsTextUp, formatCoins, isOneCoinUp } from "@/lib/coins";
import {
  earnedRewardPesos,
  goalLabel,
  isEarnMode,
  rewardShort,
  type LoyaltyRewardDTO,
} from "@/lib/loyalty-shared";
import type { PanelProgram, PendingEntry, ProgressEntry } from "@/components/LoyaltyBars";
import type { ClubMovementDTO } from "@/lib/club-shared";

// "Próximo beneficio" del Inicio del Club: cuál es el beneficio que le queda más cerca al cliente y cómo se
// cuenta su avance. Todo sale de los programas y del avance que ya calcula Fidelización; acá solo se elige y se
// escribe en palabras (en coins, como en el resto de lo que ve el cliente). Sin imports de server.

export type NextBenefitState =
  // El local no tiene ningún programa activo.
  | "empty"
  // Hay programa, pero el cliente no se identificó: no se inventa un avance.
  | "guest"
  // El cliente todavía no sumó nada.
  | "start"
  // Va sumando.
  | "progress"
  // Tiene un beneficio listo para usar.
  | "unlocked"
  // Completó todos los programas que no se repiten.
  | "done";

export interface NextBenefit {
  state: NextBenefitState;
  program: PanelProgram | null;
  // Avance y meta en las unidades de la barra: compras, o pesos de premio (que se muestran como coins).
  earned: number;
  goal: number;
  // Lo que van a sumar los pedidos todavía sin entregar (nunca pasa de lo que falta).
  pendingUnits: number;
  // Porcentajes de la barra (0 a 100).
  pct: number;
  pendingPct: number;
  // Beneficio listo para usar, si hay (del programa elegido).
  rewardLabel: string | null;
}

const EMPTY: NextBenefit = { state: "empty", program: null, earned: 0, goal: 1, pendingUnits: 0, pct: 0, pendingPct: 0, rewardLabel: null };

// El avance de un programa en las unidades de su barra.
export function programUnits(p: PanelProgram, value: number, pending: number) {
  const earnMode = isEarnMode(p);
  const goal = earnMode ? p.rewardValue : p.goal;
  const toUnits = (v: number) => (earnMode ? earnedRewardPesos({ goal: p.goal, value: v, rewardValue: p.rewardValue }) : v);
  const earned = Math.min(goal, toUnits(value));
  const pendingUnits = Math.max(0, Math.min(goal - earned, toUnits(value + pending) - earned));
  const pct = Math.max(0, Math.min(100, (earned / goal) * 100));
  const pendingPct = Math.max(0, Math.min(100 - pct, (pendingUnits / goal) * 100));
  return { goal, earned, pendingUnits, pct, pendingPct };
}

// Elige qué mostrar. `me` es null si el cliente no se identificó.
export function pickNextBenefit(
  programs: PanelProgram[],
  me: { progress: ProgressEntry[]; pending: PendingEntry[]; rewards: LoyaltyRewardDTO[] } | null
): NextBenefit {
  if (programs.length === 0) return EMPTY;
  if (!me) {
    const p = programs[0];
    return { ...EMPTY, state: "guest", program: p, goal: programUnits(p, 0, 0).goal };
  }

  const available = me.rewards.filter((r) => r.state === "AVAILABLE");
  const infos = programs.map((p) => {
    const prog = me.progress.find((x) => x.programId === p.id);
    const value = prog?.value ?? 0;
    const pending = me.pending.find((x) => x.programId === p.id)?.value ?? 0;
    return { p, completed: !!prog?.completed, reward: available.find((r) => r.programId === p.id), ...programUnits(p, value, pending) };
  });

  const ready = infos.find((i) => i.reward);
  if (ready && ready.reward) {
    return {
      state: "unlocked",
      program: ready.p,
      earned: ready.goal,
      goal: ready.goal,
      pendingUnits: 0,
      pct: 100,
      pendingPct: 0,
      rewardLabel: rewardShort(ready.reward.rewardType, ready.reward.rewardValue, true),
    };
  }

  const open = infos.filter((i) => !i.completed);
  if (open.length === 0) {
    const p = infos[0];
    return { ...EMPTY, state: "done", program: p.p, earned: p.goal, goal: p.goal, pct: 100 };
  }
  const best = open.reduce((a, b) => (b.pct + b.pendingPct > a.pct + a.pendingPct ? b : a));
  return {
    state: best.earned <= 0 && best.pendingUnits <= 0 ? "start" : "progress",
    program: best.p,
    earned: best.earned,
    goal: best.goal,
    pendingUnits: best.pendingUnits,
    pct: best.pct,
    pendingPct: best.pendingPct,
    rewardLabel: null,
  };
}

const isCoins = (p: PanelProgram) => p.type === "AMOUNT";

// "49,6" (coins) o "3" (compras): lo que lleva el cliente.
export function earnedText(p: PanelProgram, units: number): string {
  return isCoins(p) ? formatCoins(units) : String(Math.floor(units));
}

// "80 coins" o "5 compras": la meta de la barra.
export function goalText(p: PanelProgram, goal: number): string {
  return isCoins(p) ? coinsText(goal) : goalLabel("PURCHASES", goal);
}

// "faltan 30,4 coins" / "falta 1 compra". Siempre redondea hacia arriba: nunca se le dice que falta menos de lo que falta.
export function missingText(p: PanelProgram, earned: number, goal: number): string {
  const missing = Math.max(0, goal - earned);
  if (isCoins(p)) return `${isOneCoinUp(missing) ? "falta" : "faltan"} ${coinsTextUp(missing)}`;
  const n = Math.ceil(missing);
  return `${n === 1 ? "falta" : "faltan"} ${n} ${n === 1 ? "compra" : "compras"}`;
}

// "+ 4,5 coins" / "+ 1 compra": lo que suma un pedido pendiente.
export function pendingText(p: PanelProgram, units: number): string {
  if (units <= 0) return "";
  if (isCoins(p)) return `+ ${coinsText(units)}`;
  const n = Math.floor(units);
  return `+ ${n} ${n === 1 ? "compra" : "compras"}`;
}

// "¡Sumaste 4,5 coins!" / "¡Sumaste 1 compra!": el mensaje cuando el avance crece.
export function gainedText(p: PanelProgram, delta: number): string {
  if (isCoins(p)) return `¡Sumaste ${coinsText(delta)}!`;
  const n = Math.max(1, Math.round(delta));
  return `¡Sumaste ${n} ${n === 1 ? "compra" : "compras"}!`;
}

// Un movimiento reciente en palabras. null = no se muestra (programa que ya no está activo y no se puede explicar).
export function movementText(m: ClubMovementDTO, programs: PanelProgram[]): string {
  const p = programs.find((x) => x.id === m.programId);
  if (m.kind === "REDEEM") return `Usaste un beneficio (${coinsText(m.amount)} de descuento)`;
  if (!p) {
    return m.kind === "ISSUE" ? "Desbloqueaste un beneficio" : m.kind === "EARN" ? "Sumaste progreso" : "Se anuló un progreso";
  }
  if (m.kind === "ISSUE") return `Desbloqueaste ${rewardShort(p.rewardType, m.amount, true)}`;
  // Sin tope: un solo pedido puede sumar más de lo que le falta al cliente.
  const units = isEarnMode(p) ? (m.amount * p.rewardValue) / p.goal : m.amount;
  const what = isCoins(p) ? coinsText(units) : `${Math.round(m.amount)} ${Math.round(m.amount) === 1 ? "compra" : "compras"}`;
  return m.kind === "EARN" ? `Sumaste ${what}` : `Se anuló lo que sumaste (${what})`;
}
