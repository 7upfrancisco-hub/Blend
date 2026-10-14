"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import BlendCoin from "@/components/BlendCoin";
import { fmtDay } from "@/lib/billing-shared";
import { coinsText, formatCoins } from "@/lib/coins";
import {
  type LoyaltyRewardDTO,
  earnedRewardPesos,
  goalLabel,
  isEarnMode,
  remainingLabel,
  rewardConditionsText,
  rewardShort,
} from "@/lib/loyalty-shared";
import {
  clearLoyaltyIdentity,
  loadLoyaltyIdentity,
  saveLoyaltyIdentity,
} from "@/lib/loyalty-client";

// "Mis beneficios" de la carta (Fidelización). El cliente escribe el teléfono y el
// email de sus pedidos y ve una barra con su avance en cada programa (y los
// beneficios que ya puede usar). Sin reglas ni explicaciones: lo único que importa
// es cuánto lleva y cuánto le falta. Usa el tema del storefront (colores de marca).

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
  const [email, setEmail] = useState("");
  const [data, setData] = useState<MyBenefits | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Número del último intento: si el cliente envía el formulario mientras todavía
  // vuelve la entrada automática con lo guardado en el navegador, la respuesta vieja
  // (que puede fallar) no tiene que pisar a la nueva.
  const attempt = useRef(0);

  async function load(p: string, e: string, auto = false) {
    const mine = ++attempt.current;
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<MyBenefits>(`/api/${tenantSlug}/loyalty/me`, {
        method: "POST",
        body: JSON.stringify({ phone: p, email: e }),
      });
      if (mine !== attempt.current) return;
      saveLoyaltyIdentity(tenantSlug, { phone: p, email: e });
      setData(result);
    } catch (err) {
      if (mine !== attempt.current) return;
      setData(null);
      if (auto) {
        // Lo recordado ya no sirve (por ejemplo, el local corrigió el email): se vuelve
        // al formulario sin mostrar un error que el cliente no provocó.
        clearLoyaltyIdentity(tenantSlug);
      } else {
        setError((err as ApiError).message);
      }
    } finally {
      if (mine === attempt.current) setLoading(false);
    }
  }

  // Si ya se identificó antes en este navegador, entra directo.
  useEffect(() => {
    const saved = loadLoyaltyIdentity(tenantSlug);
    if (saved) {
      setPhone(saved.phone);
      setEmail(saved.email);
      load(saved.phone, saved.email, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantSlug]);

  function logout() {
    attempt.current++;
    clearLoyaltyIdentity(tenantSlug);
    setData(null);
    setPhone("");
    setEmail("");
    setError(null);
  }

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!phone.trim() || !email.trim()) {
      setError("Completá tu teléfono y tu email.");
      return;
    }
    load(phone.trim(), email.trim());
  }

  const available = data?.rewards.filter((r) => r.state === "AVAILABLE") ?? [];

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
          <form onSubmit={submit} className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              Ingresá el teléfono y el email de tus pedidos para ver tu avance.
            </p>
            <input
              value={phone}
              onChange={(ev) => setPhone(ev.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="Tu teléfono"
              className={inputClass}
            />
            <input
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              placeholder="Tu email"
              className={inputClass}
            />
            {error && <p className="text-sm text-red-500">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-accent-solid px-4 py-3 font-semibold text-on-accent transition hover:bg-accent-solid-hover disabled:opacity-60"
            >
              {loading ? "Verificando..." : "Ver mi avance"}
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-5">
            {available.length > 0 && (
              <section className="flex flex-col gap-2">
                {available.map((r) => (
                  <div key={r.id} className="rounded-xl border-2 border-accent bg-accent/10 p-4">
                    <p className="flex items-center gap-2 text-xl font-bold text-accent">
                      {r.rewardType === "FIXED" && <BlendCoin size={30} />}
                      {rewardShort(r.rewardType, r.rewardValue, true)}
                    </p>
                    <p className="text-sm text-fg">¡Tenés este beneficio para usar! Lo aplicás al finalizar tu compra.</p>
                    <p className="mt-1 text-xs text-muted">
                      Vence el {fmtDay(r.expiresAt)}
                      {rewardConditionsText(r, true) && ` · ${rewardConditionsText(r, true)}`}
                    </p>
                  </div>
                ))}
              </section>
            )}

            <section className="flex flex-col gap-3">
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
                        <ProgressBar
                          type={p.type}
                          goal={isEarnMode(p) ? p.rewardValue : p.goal}
                          value={
                            isEarnMode(p)
                              ? earnedRewardPesos({ goal: p.goal, value, rewardValue: p.rewardValue })
                              : value
                          }
                        />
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
            </section>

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

// La barra de avance: "3 de 5 compras" / "40,5 de 100 coins".
function ProgressBar({ type, goal, value }: { type: "PURCHASES" | "AMOUNT"; goal: number; value: number }) {
  const pct = Math.max(0, Math.min(100, (value / goal) * 100));
  return (
    <div className="mt-2">
      <div className="h-4 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-accent-solid transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-sm font-semibold text-fg">
        {type === "PURCHASES"
          ? `${Math.floor(value)} de ${goalLabel(type, goal)}`
          : `${formatCoins(value)} de ${coinsText(goal)}`}
      </p>
    </div>
  );
}
