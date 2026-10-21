"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import BlendCoin from "@/components/BlendCoin";
import { fmtDay } from "@/lib/billing-shared";
import LoyaltyBars, { type PanelProgram, type PendingEntry, type ProgressEntry } from "@/components/LoyaltyBars";
import SurpriseInfo from "@/components/SurpriseInfo";
import { type LoyaltyRewardDTO, rewardConditionsText, rewardShort } from "@/lib/loyalty-shared";
import type { PublicSurpriseDTO } from "@/lib/loyalty-surprise-shared";
import {
  clearLoyaltyIdentity,
  loadLoyaltyIdentity,
  saveLoyaltyIdentity,
} from "@/lib/loyalty-client";

// "Mis beneficios" de la carta (Fidelización). El cliente escribe el teléfono y el
// email de sus pedidos y ve una barra con su avance en cada programa (y los
// beneficios que ya puede usar). Sin reglas ni explicaciones: lo único que importa
// es cuánto lleva y cuánto le falta. Usa el tema del storefront (colores de marca).

export type { PanelProgram };

interface MyBenefits {
  firstName: string;
  progress: ProgressEntry[];
  pending: PendingEntry[];
  rewards: LoyaltyRewardDTO[];
}

const inputClass =
  "min-w-0 rounded-lg border border-line bg-surface-2 px-4 py-2 focus:border-accent focus:outline-none";

export default function LoyaltyPanel({
  tenantSlug,
  programs,
  surprises = [],
  onClose,
}: {
  tenantSlug: string;
  programs: PanelProgram[];
  // Sorpresas activas del local (reglas y premios posibles).
  surprises?: PublicSurpriseDTO[];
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
              Ingresá el teléfono y el email de tus pedidos para ver tu avance y tus premios.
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
            {surprises.length > 0 && (
              <div className="mt-2">
                <SurpriseInfo surprises={surprises} />
              </div>
            )}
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
                    <p className="text-sm text-fg">
                      {r.surpriseId
                        ? "¡Ganaste este premio sorpresa! Lo aplicás al finalizar tu próxima compra."
                        : "¡Tenés este beneficio para usar! Lo aplicás al finalizar tu compra."}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      Vence el {fmtDay(r.expiresAt)}
                      {rewardConditionsText(r, true) && ` · ${rewardConditionsText(r, true)}`}
                    </p>
                  </div>
                ))}
              </section>
            )}

            <LoyaltyBars programs={programs} progress={data.progress} pending={data.pending} />

            {surprises.length > 0 && <SurpriseInfo surprises={surprises} />}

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
