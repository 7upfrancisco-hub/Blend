"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import BlendCoin from "@/components/BlendCoin";
import { fmtDay } from "@/lib/billing-shared";
import { coinsText, formatCoins } from "@/lib/coins";
import { formatCurrency } from "@/types";
import {
  type LoyaltyRewardDTO,
  COINS_NOTE,
  LOYALTY_REWARD_STATE_LABELS,
  earnedRewardPesos,
  isEarnMode,
  goalLabel,
  programConditionsText,
  programRuleText,
  remainingLabel,
  rewardConditionsText,
  rewardShort,
} from "@/lib/loyalty-shared";
import {
  clearLoyaltyIdentity,
  loadLoyaltyIdentity,
  recalledLoyaltyCode,
  saveLoyaltyIdentity,
} from "@/lib/loyalty-client";

// "Mis beneficios" de la carta (Fidelización). El cliente se identifica con su
// teléfono y su código; ve su avance en cada programa, los beneficios que ganó y
// un historial corto. Usa el tema del storefront (colores de marca del local).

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

interface MyBenefits {
  firstName: string;
  progress: { programId: string; value: number; cycle: number; completed: boolean }[];
  rewards: LoyaltyRewardDTO[];
}

const inputClass =
  "min-w-0 rounded-lg border border-line bg-surface-2 px-4 py-2 focus:border-accent focus:outline-none";

export default function LoyaltyPanel({
  tenantSlug,
  programs,
  onClose,
}: {
  tenantSlug: string;
  programs: PanelProgram[];
  onClose: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [data, setData] = useState<MyBenefits | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Número del último intento: si el cliente envía el formulario mientras todavía
  // vuelve la entrada automática con lo guardado en el navegador, la respuesta vieja
  // (que puede fallar) no tiene que pisar a la nueva.
  const attempt = useRef(0);

  async function load(p: string, c: string) {
    const mine = ++attempt.current;
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<MyBenefits>(`/api/${tenantSlug}/loyalty/me`, {
        method: "POST",
        body: JSON.stringify({ phone: p, code: c }),
      });
      if (mine !== attempt.current) return;
      saveLoyaltyIdentity(tenantSlug, { phone: p, code: c });
      setData(result);
    } catch (err) {
      if (mine !== attempt.current) return;
      setData(null);
      setError((err as ApiError).message);
    } finally {
      if (mine === attempt.current) setLoading(false);
    }
  }

  // Si ya se identificó antes en este navegador, entra directo.
  useEffect(() => {
    const saved = loadLoyaltyIdentity(tenantSlug);
    if (saved) {
      setPhone(saved.phone);
      setCode(saved.code);
      load(saved.phone, saved.code);
    } else {
      setCode(recalledLoyaltyCode(tenantSlug));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantSlug]);

  function logout() {
    attempt.current++;
    clearLoyaltyIdentity(tenantSlug);
    setData(null);
    setPhone("");
    setCode("");
    setError(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim() || !code.trim()) {
      setError("Completá tu teléfono y tu código.");
      return;
    }
    load(phone.trim(), code.trim());
  }

  const available = data?.rewards.filter((r) => r.state === "AVAILABLE") ?? [];
  const history = data?.rewards.filter((r) => r.state !== "AVAILABLE") ?? [];

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 sm:items-center">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-line bg-surface p-6 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-fg">
              <BlendCoin size={26} />
              Mis beneficios
            </h2>
            {data && <p className="text-sm text-muted">Hola, {data.firstName}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="shrink-0 rounded-lg px-2 py-1 text-xl leading-none text-muted hover:bg-surface-2"
          >
            ×
          </button>
        </div>

        {!data ? (
          <>
            <div className="mb-5 flex flex-col gap-3">
              {programs.map((p) => (
                <div key={p.id} className="rounded-xl border border-line bg-surface-2 p-4">
                  <p className="font-semibold text-accent">{p.name}</p>
                  <p className="mt-1 text-sm text-fg">{programRuleText(p, true)}</p>
                  <p className="mt-1 text-xs text-muted">{programConditionsText(p, true)}</p>
                </div>
              ))}
            </div>

            <p className="mb-4 text-xs text-muted">{COINS_NOTE}</p>

            <form onSubmit={submit} className="flex flex-col gap-3">
              <p className="text-sm text-muted">
                Ingresá con tu teléfono y tu código para ver tus coins. Tu código está en el
                seguimiento de tu pedido.
              </p>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                placeholder="Tu teléfono (el de tus pedidos)"
                className={inputClass}
              />
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={12}
                autoCapitalize="characters"
                placeholder="Tu código de fidelización"
                className={inputClass + " font-mono uppercase tracking-widest"}
              />
              {error && <p className="text-sm text-red-500">{error}</p>}
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg bg-accent-solid px-4 py-3 font-semibold text-on-accent transition hover:bg-accent-solid-hover disabled:opacity-60"
              >
                {loading ? "Verificando..." : "Ver mis beneficios"}
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-col gap-5">
            {available.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">
                  Para usar ahora
                </h3>
                {available.map((r) => (
                  <div key={r.id} className="rounded-xl border-2 border-accent bg-accent/10 p-4">
                    <p className="flex items-center gap-2 text-xl font-bold text-accent">
                      {r.rewardType === "FIXED" && <BlendCoin size={30} />}
                      {rewardShort(r.rewardType, r.rewardValue, true)}
                    </p>
                    <p className="text-sm text-fg">{r.programName}</p>
                    <p className="mt-1 text-xs text-muted">
                      Vence el {fmtDay(r.expiresAt)}
                      {rewardConditionsText(r, true) && ` · ${rewardConditionsText(r, true)}`}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      Lo aplicás al finalizar tu compra.
                    </p>
                  </div>
                ))}
              </section>
            )}

            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Tu avance</h3>
              {programs.map((p) => {
                const prog = data.progress.find((x) => x.programId === p.id);
                const value = prog?.value ?? 0;
                return (
                  <div key={p.id} className="rounded-xl border border-line p-4">
                    <p className="font-semibold text-fg">{p.name}</p>
                    {prog?.completed ? (
                      <p className="mt-1 text-sm text-muted">¡Completaste este programa!</p>
                    ) : (
                      <>
                        <ProgressView
                          type={p.type}
                          goal={isEarnMode(p) ? p.rewardValue : p.goal}
                          value={isEarnMode(p) ? earnedRewardPesos({ goal: p.goal, value, rewardValue: p.rewardValue }) : value}
                        />
                        <p className="mt-2 text-sm text-fg">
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
                    <p className="mt-1 text-xs text-muted">{programRuleText(p, true)}</p>
                  </div>
                );
              })}
            </section>

            {history.length > 0 && (
              <section className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Historial</h3>
                <ul className="flex flex-col divide-y divide-line text-sm">
                  {history.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-muted">
                      <span>
                        {rewardShort(r.rewardType, r.rewardValue, true)} · {r.programName}
                      </span>
                      <span className="shrink-0 text-xs">
                        {LOYALTY_REWARD_STATE_LABELS[r.state]}
                        {r.state === "USED" && r.rewardType === "PERCENT" && r.discountAmount != null && ` (−${formatCurrency(r.discountAmount)})`}
                        {r.state === "EXPIRED" && ` el ${fmtDay(r.expiresAt)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <p className="text-xs text-muted">{COINS_NOTE}</p>

            <button
              type="button"
              onClick={logout}
              className="self-start text-xs font-medium text-muted underline hover:text-fg"
            >
              No soy yo / cambiar de cuenta
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Puntitos para metas chicas de compras ("●●●●○"), barra para el resto.
function ProgressView({ type, goal, value }: { type: "PURCHASES" | "AMOUNT"; goal: number; value: number }) {
  if (type === "PURCHASES" && goal <= 12) {
    const filled = Math.min(goal, Math.floor(value));
    return (
      <div className="mt-2 flex items-center gap-3">
        <div className="flex gap-1.5" aria-hidden="true">
          {Array.from({ length: goal }, (_, i) => (
            <span
              key={i}
              className={
                "h-4 w-4 rounded-full border-2 border-accent " + (i < filled ? "bg-accent-solid" : "bg-transparent")
              }
            />
          ))}
        </div>
        <span className="text-sm font-semibold text-fg">
          {filled} de {goalLabel(type, goal)}
        </span>
      </div>
    );
  }
  const pct = Math.max(0, Math.min(100, (value / goal) * 100));
  return (
    <div className="mt-2">
      <div className="h-3 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-accent-solid" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-sm font-semibold text-fg">
        {type === "PURCHASES"
          ? `${Math.floor(value)} de ${goalLabel(type, goal)}`
          : `${formatCoins(value)} de ${coinsText(goal)}`}
      </p>
    </div>
  );
}
