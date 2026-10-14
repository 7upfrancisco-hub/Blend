"use client";

import { coinsText, formatCoins } from "@/lib/coins";
import { earnedRewardPesos, goalLabel, isEarnMode, remainingLabel } from "@/lib/loyalty-shared";

// Las barras de avance de Fidelización que ve el cliente (en "Mis beneficios" y en el
// seguimiento del pedido). Lo ya ganado va en el color del local; lo que van a sumar
// los pedidos todavía sin cobrar va en gris y pasa a color cuando el pedido se entrega.

export interface PanelProgram {
  id: string;
  name: string;
  type: "PURCHASES" | "AMOUNT";
  goal: number;
  minPurchase: number;
  rewardType: "FIXED" | "PERCENT";
  rewardValue: number;
  minRedeem: number;
  validDays: number;
  enabledDays: number[];
  repeatable: boolean;
}

export interface ProgressEntry {
  programId: string;
  value: number;
  completed: boolean;
}

export interface PendingEntry {
  programId: string;
  value: number;
}

// Gris que se lee bien en el tema claro y en el oscuro.
const PENDING_COLOR = "rgb(156 163 175 / 0.75)";

export default function LoyaltyBars({
  programs,
  progress,
  pending,
}: {
  programs: PanelProgram[];
  progress: ProgressEntry[];
  pending: PendingEntry[];
}) {
  return (
    <div className="flex flex-col gap-3">
      {programs.map((p) => {
        const prog = progress.find((x) => x.programId === p.id);
        const value = prog?.value ?? 0;
        const pend = pending.find((x) => x.programId === p.id)?.value ?? 0;
        return (
          <div key={p.id} className="rounded-xl border border-line p-4">
            <p className="font-semibold text-fg">{p.name}</p>
            {prog?.completed ? (
              <p className="mt-1 text-sm text-muted">¡Completaste este programa!</p>
            ) : (
              <>
                <ProgressBar program={p} value={value} pending={pend} />
                <p className="mt-2 text-sm text-muted">
                  {remainingLabel(
                    {
                      type: p.type,
                      goal: p.goal,
                      value,
                      rewardType: p.rewardType,
                      rewardValue: p.rewardValue,
                    },
                    true
                  )}
                </p>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ProgressBar({ program: p, value, pending }: { program: PanelProgram; value: number; pending: number }) {
  // Todo en las unidades de la barra: compras, o coins cuando el cliente va ganando coins.
  const earnMode = isEarnMode(p);
  const barGoal = earnMode ? p.rewardValue : p.goal;
  const toUnits = (v: number) =>
    earnMode ? earnedRewardPesos({ goal: p.goal, value: v, rewardValue: p.rewardValue }) : v;
  const earned = toUnits(value);
  // Lo pendiente nunca pasa de lo que falta para llegar a la meta.
  const pendingUnits = Math.max(0, toUnits(value + pending) - earned);

  const earnedPct = Math.max(0, Math.min(100, (earned / barGoal) * 100));
  const pendingPct = Math.max(0, Math.min(100 - earnedPct, (pendingUnits / barGoal) * 100));

  const pendingText =
    pendingUnits <= 0
      ? null
      : p.type === "PURCHASES"
        ? `+ ${Math.floor(pendingUnits)} ${Math.floor(pendingUnits) === 1 ? "compra pendiente" : "compras pendientes"}`
        : `+ ${coinsText(pendingUnits)} ${coinsText(pendingUnits) === "1 coin" ? "pendiente" : "pendientes"}`;

  return (
    <div className="mt-2">
      <div className="flex h-4 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full bg-accent-solid transition-all" style={{ width: `${earnedPct}%` }} />
        <div className="h-full transition-all" style={{ width: `${pendingPct}%`, backgroundColor: PENDING_COLOR }} />
      </div>
      <p className="mt-1 text-sm font-semibold text-fg">
        {p.type === "PURCHASES"
          ? `${Math.floor(earned)} de ${goalLabel(p.type, barGoal)}`
          : `${formatCoins(earned)} de ${coinsText(barGoal)}`}
        {pendingText && <span className="ml-2 font-normal text-muted">{pendingText}</span>}
      </p>
      {pendingText && (
        <p className="mt-0.5 text-xs text-muted">Los pendientes se suman cuando se entrega tu pedido.</p>
      )}
    </div>
  );
}
