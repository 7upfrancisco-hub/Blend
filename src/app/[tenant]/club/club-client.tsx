"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, ApiError } from "@/lib/api-client";
import ThemeToggle from "@/components/ThemeToggle";
import BlendCoin from "@/components/BlendCoin";
import LoyaltyBars, { type PendingEntry, type ProgressEntry } from "@/components/LoyaltyBars";
import SurpriseInfo from "@/components/SurpriseInfo";
import { fmtDay } from "@/lib/billing-shared";
import {
  COINS_NOTE,
  type LoyaltyRewardDTO,
  rewardConditionsText,
  rewardShort,
} from "@/lib/loyalty-shared";
import {
  clearLoyaltyIdentity,
  loadLoyaltyIdentity,
  saveLoyaltyIdentity,
} from "@/lib/loyalty-client";
import { savePendingClubReward } from "@/lib/club-client";
import { CLUB_ORDER_STATUS_LABEL, type ClubOrderDTO } from "@/lib/club-shared";
import type { PublicClubDTO } from "@/lib/club";
import { formatCurrency } from "@/types";

// Club del local (integración "club"): la parte pública (historia y galería, sin identificarse) y
// la privada (coins, premios y compras del cliente, con teléfono + email como en "Mis beneficios").
// Desde cualquier sección hay un botón fijo para volver a la carta. Usa el tema del storefront.

type Tab = "inicio" | "coins" | "premios" | "compras";

const TABS: { id: Tab; label: string }[] = [
  { id: "inicio", label: "Inicio" },
  { id: "coins", label: "Mis coins" },
  { id: "premios", label: "Mis premios" },
  { id: "compras", label: "Mis compras" },
];

interface MyClub {
  firstName: string;
  progress: ProgressEntry[];
  pending: PendingEntry[];
  rewards: LoyaltyRewardDTO[];
  orders: ClubOrderDTO[];
}

const inputClass =
  "min-w-0 rounded-lg border border-line bg-surface-2 px-4 py-2 focus:border-accent focus:outline-none";

export default function ClubClient({ tenantSlug }: { tenantSlug: string }) {
  const router = useRouter();
  const [club, setClub] = useState<PublicClubDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("inicio");

  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [me, setMe] = useState<MyClub | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Igual que en "Mis beneficios": si vuelve la entrada automática mientras el cliente ya envió el
  // formulario, la respuesta vieja no tiene que pisar a la nueva.
  const attempt = useRef(0);

  useEffect(() => {
    apiFetch<PublicClubDTO>(`/api/${tenantSlug}/club`)
      .then(setClub)
      .catch((err: ApiError) => setLoadError(err.message));
  }, [tenantSlug]);

  async function load(p: string, e: string, auto = false) {
    const mine = ++attempt.current;
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<MyClub>(`/api/${tenantSlug}/club/me`, {
        method: "POST",
        body: JSON.stringify({ phone: p, email: e }),
      });
      if (mine !== attempt.current) return;
      saveLoyaltyIdentity(tenantSlug, { phone: p, email: e });
      setMe(result);
    } catch (err) {
      if (mine !== attempt.current) return;
      setMe(null);
      if (auto) clearLoyaltyIdentity(tenantSlug);
      else setError((err as ApiError).message);
    } finally {
      if (mine === attempt.current) setLoading(false);
    }
  }

  // Si ya se identificó antes en este navegador (carta, checkout o "Mis beneficios"), entra directo.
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
    setMe(null);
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

  function chooseReward(r: LoyaltyRewardDTO) {
    savePendingClubReward(tenantSlug, {
      rewardId: r.id,
      label: rewardShort(r.rewardType, r.rewardValue, true),
      phone: phone.trim(),
      email: email.trim(),
    });
    router.push(`/${tenantSlug}/menu`);
  }

  if (loadError) {
    return (
      <div className="storefront min-h-screen">
        <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-sm text-muted">{loadError}</p>
          <Link
            href={`/${tenantSlug}/menu`}
            className="rounded-lg bg-accent-solid px-5 py-3 font-semibold text-on-accent transition hover:bg-accent-solid-hover"
          >
            Ir a la carta
          </Link>
        </main>
      </div>
    );
  }

  if (!club) {
    return (
      <div className="storefront min-h-screen">
        <p className="p-6 text-muted">Cargando...</p>
      </div>
    );
  }

  const heading = club.title || `Club ${club.storeName}`;
  const available = me?.rewards.filter((r) => r.state === "AVAILABLE") ?? [];
  const pastRewards = me?.rewards.filter((r) => r.state !== "AVAILABLE") ?? [];

  const identifyForm = (what: string) => (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5">
      <p className="text-sm text-muted">
        Ingresá el teléfono y el email de tus pedidos para ver {what}.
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
        {loading ? "Verificando..." : "Ingresar"}
      </button>
      <p className="text-xs text-muted">
        Comprar no te exige tener cuenta: esto es solo para ver lo que ya juntaste.
      </p>
    </form>
  );

  return (
    <div className="storefront min-h-screen pb-28">
      <ThemeToggle />

      {club.coverImageUrl ? (
        <header className="relative h-44 overflow-hidden border-b border-line sm:h-60">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={club.coverImageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
          <div className="relative flex h-full flex-col justify-end px-6 py-4">
            <p className="text-xs font-medium uppercase tracking-wide text-white/80">{club.storeName}</p>
            <h1 className="text-2xl font-bold text-white drop-shadow-sm sm:text-3xl">{heading}</h1>
          </div>
        </header>
      ) : (
        <header className="border-b border-line bg-surface px-6 py-6">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{club.storeName}</p>
          <h1 className="text-2xl font-bold text-accent sm:text-3xl">{heading}</h1>
        </header>
      )}

      <nav
        aria-label="Secciones del Club"
        className="sticky top-0 z-[5] border-b border-line bg-surface px-4 py-2"
      >
        <div className="mx-auto flex max-w-2xl gap-1 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? "page" : undefined}
            className={
              "shrink-0 rounded-full px-4 py-2 text-sm font-medium transition " +
              (tab === t.id ? "bg-accent-solid text-on-accent" : "text-muted hover:bg-surface-2 hover:text-fg")
            }
          >
            {t.label}
          </button>
        ))}
        </div>
      </nav>

      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-6">
        {tab === "inicio" && (
          <>
            {club.story ? (
              <section>
                <h2 className="mb-2 text-lg font-bold text-fg">Nuestra historia</h2>
                <p className="whitespace-pre-line text-sm leading-relaxed text-muted">{club.story}</p>
              </section>
            ) : (
              <section>
                <h2 className="mb-2 text-lg font-bold text-fg">Bienvenido al Club</h2>
                <p className="text-sm text-muted">
                  Cada pedido te acerca a tus premios. Mirá tu avance en “Mis coins”.
                </p>
              </section>
            )}

            {club.gallery.length > 0 && (
              <section>
                <div className="grid grid-cols-2 gap-2">
                  {club.gallery.map((url, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={`${i}-${url}`}
                      src={url}
                      alt=""
                      loading="lazy"
                      className={
                        "w-full rounded-xl border border-line object-cover " +
                        (i === 0 ? "col-span-2 aspect-[16/10]" : "aspect-square")
                      }
                    />
                  ))}
                </div>
              </section>
            )}

            {club.instagramHandle && (
              <a
                href={`https://instagram.com/${club.instagramHandle.replace(/^@/, "")}`}
                target="_blank"
                rel="noreferrer"
                className="self-start text-sm font-medium text-accent underline"
              >
                Seguinos en Instagram
              </a>
            )}

            {club.surprises.length > 0 && <SurpriseInfo surprises={club.surprises} />}
          </>
        )}

        {tab !== "inicio" && !me && identifyForm(
          tab === "coins" ? "tu avance" : tab === "premios" ? "tus premios" : "tus compras"
        )}

        {tab !== "inicio" && me && (
          <>
            <p className="text-sm text-muted">Hola, {me.firstName}</p>

            {tab === "coins" && (
              <>
                <LoyaltyBars programs={club.programs} progress={me.progress} pending={me.pending} />
                <p className="text-xs text-muted">{COINS_NOTE}</p>
              </>
            )}

            {tab === "premios" && (
              <>
                {available.length === 0 ? (
                  <p className="rounded-xl border border-line p-4 text-sm text-muted">
                    Todavía no tenés premios para usar. Seguí sumando en “Mis coins”.
                  </p>
                ) : (
                  <section className="flex flex-col gap-3">
                    {available.map((r) => (
                      <div key={r.id} className="rounded-xl border-2 border-accent bg-accent/10 p-4">
                        <p className="flex items-center gap-2 text-xl font-bold text-accent">
                          {r.rewardType === "FIXED" && <BlendCoin size={30} />}
                          {rewardShort(r.rewardType, r.rewardValue, true)}
                        </p>
                        <p className="text-sm text-fg">
                          {r.surpriseId ? "¡Ganaste este premio sorpresa!" : r.programName}
                        </p>
                        <p className="mt-1 text-xs text-muted">
                          Vence el {fmtDay(r.expiresAt)}
                          {rewardConditionsText(r, true) && ` · ${rewardConditionsText(r, true)}`}
                        </p>
                        <button
                          type="button"
                          onClick={() => chooseReward(r)}
                          className="mt-3 w-full rounded-lg bg-accent-solid px-4 py-3 font-semibold text-on-accent transition hover:bg-accent-solid-hover"
                        >
                          Usar en mi próximo pedido
                        </button>
                      </div>
                    ))}
                  </section>
                )}

                {pastRewards.length > 0 && (
                  <section>
                    <h2 className="mb-2 text-sm font-semibold text-fg">Anteriores</h2>
                    <ul className="flex flex-col gap-2">
                      {pastRewards.map((r) => (
                        <li
                          key={r.id}
                          className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-sm"
                        >
                          <span className="text-fg">{rewardShort(r.rewardType, r.rewardValue, true)}</span>
                          <span className="text-xs text-muted">
                            {r.state === "USED" ? "Usado" : r.state === "EXPIRED" ? "Vencido" : "Anulado"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <p className="text-xs text-muted">{COINS_NOTE}</p>
              </>
            )}

            {tab === "compras" && (
              <>
                {me.orders.length === 0 ? (
                  <p className="rounded-xl border border-line p-4 text-sm text-muted">
                    Todavía no hay compras para mostrar.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {me.orders.map((o) => (
                      <li key={o.id} className="rounded-xl border border-line p-3">
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-semibold text-fg">Pedido #{o.number}</span>
                          <span className="font-semibold text-fg">{formatCurrency(o.total)}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-3 text-xs text-muted">
                          <span>{fmtDay(o.createdAt)}</span>
                          <span>{CLUB_ORDER_STATUS_LABEL[o.status]}</span>
                        </div>
                        {o.rewardName && (
                          <p className="mt-1 text-xs text-accent">Usaste un beneficio: {o.rewardName}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            <button
              type="button"
              onClick={logout}
              className="self-start text-xs font-medium text-muted underline hover:text-fg"
            >
              No soy yo / cambiar de cuenta
            </button>
          </>
        )}
      </main>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface/95 px-6 py-3 backdrop-blur">
        <Link
          href={`/${tenantSlug}/menu`}
          className="mx-auto block max-w-2xl rounded-xl bg-accent-solid px-4 py-3.5 text-center font-semibold text-on-accent shadow-lg transition hover:bg-accent-solid-hover"
        >
          Volver a pedir
        </Link>
      </div>
    </div>
  );
}
