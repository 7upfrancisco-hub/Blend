"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import ThemeToggle from "@/components/ThemeToggle";
import BlendCoin from "@/components/BlendCoin";
import LoyaltyBars, { type PendingEntry, type ProgressEntry } from "@/components/LoyaltyBars";
import SurpriseInfo from "@/components/SurpriseInfo";
import ClubVideo from "@/components/ClubVideo";
import ClubLanding, { ClubHistory, type ClubAccessState, type ClubTab } from "./club-landing";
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
import { savePendingClubReward, trackClubEvent } from "@/lib/club-client";
import { CLUB_ORDER_STATUS_LABEL, clubToneColors, normalizeClubContent, resolveClubFavorites, type ClubEventType, type ClubMovementDTO, type ClubOrderDTO } from "@/lib/club-shared";
import type { PublicClubDTO } from "@/lib/club";
import { formatCurrency, type CategoryDTO } from "@/types";

// Club del local (integración "club"): la parte pública (historia y galería, sin identificarse) y
// la privada (coins, premios y compras del cliente, con teléfono + email como en "Mis beneficios").
// Desde cualquier sección hay un botón fijo para volver a la carta. Usa el tema del storefront.

type Tab = ClubTab;

const TABS: { id: Exclude<Tab, "historia">; label: string }[] = [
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
  movements: ClubMovementDTO[];
}

const inputClass =
  "min-w-0 rounded-lg border border-line bg-surface-2 px-4 py-2 focus:border-accent focus:outline-none";

export default function ClubClient({
  tenantSlug,
  club: initialClub,
  headingClass: initialHeadingClass,
  preview = false,
  headingClasses,
}: {
  tenantSlug: string;
  // Contenido del Club, cargado por el servidor.
  club: PublicClubDTO;
  // Clase de la tipografía de los títulos (vacía = la de la carta).
  headingClass: string;
  // Vista previa del panel: el contenido llega por mensaje desde el editor (sin guardar), no se identifica a
  // nadie y los enlaces no navegan.
  preview?: boolean;
  // Solo en la vista previa: clase de cada tipografía, para ver el cambio de fuente al instante.
  headingClasses?: Record<string, string>;
}) {
  const router = useRouter();
  const [club, setClub] = useState(initialClub);
  const [tab, setTab] = useState<Tab>("inicio");
  // La sección de cierre ya trae su botón: mientras se ve, la pastilla flotante se esconde.
  const [closingVisible, setClosingVisible] = useState(false);

  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [me, setMe] = useState<MyClub | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Igual que en "Mis beneficios": si vuelve la entrada automática mientras el cliente ya envió el
  // formulario, la respuesta vieja no tiene que pisar a la nueva.
  const attempt = useRef(0);

  // Vista previa: los favoritos que se están editando se resuelven con la carta de hoy (la misma que ve el público).
  const [previewMenu, setPreviewMenu] = useState<CategoryDTO[] | null>(null);
  useEffect(() => {
    if (!preview) return;
    apiFetch<CategoryDTO[]>(`/api/${tenantSlug}/menu`).then(setPreviewMenu).catch(() => setPreviewMenu([]));
  }, [preview, tenantSlug]);
  const favorites = useMemo(
    () => (preview && previewMenu ? resolveClubFavorites(previewMenu, club.content.favorites.productIds) : club.favorites),
    [preview, previewMenu, club.content.favorites.productIds, club.favorites]
  );

  // Mide qué se toca (sin datos personales). La vista previa del panel no mide.
  const track = useCallback(
    (type: ClubEventType, target = "") => {
      if (!preview) trackClubEvent(tenantSlug, type, target);
    },
    [preview, tenantSlug]
  );

  useEffect(() => {
    if (!preview) return;
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin || e.data?.type !== "club-preview") return;
      const content = normalizeClubContent(e.data.content);
      setClub((c) => ({
        ...c,
        title: typeof e.data.title === "string" ? e.data.title : c.title,
        content,
        characters: content.characters.length > 0 ? content.characters : c.footerCharacters,
      }));
    }
    window.addEventListener("message", onMessage);
    window.parent?.postMessage({ type: "club-preview-ready" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, [preview]);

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
    if (preview) return;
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
    track("reward_use");
    savePendingClubReward(tenantSlug, {
      rewardId: r.id,
      label: rewardShort(r.rewardType, r.rewardValue, true),
      phone: phone.trim(),
      email: email.trim(),
    });
    router.push(`/${tenantSlug}/menu`);
  }

  const headingClass = preview && headingClasses ? (headingClasses[club.content.style.headingFont] ?? "") : initialHeadingClass;
  const heading = club.title || `Club ${club.storeName}`;

  useEffect(() => {
    if (tab === "historia" || tab === "coins" || tab === "premios" || tab === "compras") track("section_open", tab);
    if (tab === "premios") track("rewards_visit");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Al cambiar de sección, se vuelve a la parte de arriba de esa sección (debajo del banner).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const nav = document.getElementById("club-nav");
    if (nav && window.scrollY > nav.offsetTop) window.scrollTo({ top: nav.offsetTop, behavior: "auto" });
  }, [tab]);

  // Lo que dicen las tarjetas de acceso del Inicio.
  const firstProgram = club.programs[0];
  const firstProgress = firstProgram ? me?.progress.find((p) => p.programId === firstProgram.id) : undefined;
  const availableCount = me ? me.rewards.filter((r) => r.state === "AVAILABLE").length : 0;
  const accessState: ClubAccessState = me
    ? {
        loggedIn: true,
        coins:
          firstProgram?.type === "PURCHASES" && firstProgress
            ? firstProgress.completed
              ? "¡Completaste el programa!"
              : `${firstProgress.value} de ${firstProgram.goal} compras`
            : "Mirá tu avance",
        premios: availableCount === 0 ? "Sin premios por ahora" : `${availableCount} ${availableCount === 1 ? "disponible" : "disponibles"}`,
        compras: me.orders.length === 0 ? "Sin compras todavía" : `${me.orders.length >= 20 ? "20+" : me.orders.length} ${me.orders.length === 1 ? "pedido" : "pedidos"}`,
      }
    : { loggedIn: false, coins: "Ingresá para ver", premios: "Ingresá para ver", compras: "Ingresá para ver" };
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
    <div
      className="storefront min-h-screen"
      onClickCapture={preview ? (e) => { if ((e.target as HTMLElement).closest("a")) e.preventDefault(); } : undefined}
    >
      {/* En Inicio los colores son los de cada sección, así que el cambio de tema no aplica. */}
      {tab !== "inicio" && tab !== "historia" && <ThemeToggle />}

      {club.coverImageUrl || club.content.banner.videoUrl ? (
        <header className="relative h-52 overflow-hidden border-b border-line bg-neutral-900 sm:h-72">
          {club.coverImageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={club.coverImageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          )}
          {club.content.banner.videoUrl && <ClubVideo key={club.content.banner.videoUrl} src={club.content.banner.videoUrl} />}
          {club.content.style.look !== "retro" && <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />}
          <div className={"relative flex h-full flex-col justify-end " + (club.content.style.look === "retro" ? "" : "px-6 py-4")}>
            {/* Estilo retro: el título va sobre una franja sólida (se lee igual con portadas claras). */}
            <div
              style={club.content.style.look === "retro" ? { backgroundColor: clubToneColors(club.content.style, club.accent).dark.bg, borderTop: `4px solid ${clubToneColors(club.content.style, club.accent).dark.highlight}` } : undefined}
              className={club.content.style.look === "retro" ? "px-6 py-3" : undefined}
            >
              <p className="text-xs font-medium uppercase tracking-wide text-white/80">{club.storeName}</p>
              <h1 className={headingClass + " text-3xl font-extrabold text-white drop-shadow-sm sm:text-4xl" + (club.content.style.look === "retro" ? " uppercase italic" : "")}>{heading}</h1>
              {club.content.tagline && <p className="mt-1 text-sm text-white/85 sm:text-base">{club.content.tagline}</p>}
            </div>
          </div>
        </header>
      ) : (
        <header className="border-b border-line bg-surface px-6 py-6">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{club.storeName}</p>
          <h1 className={headingClass + " text-3xl font-extrabold text-accent sm:text-4xl"}>{heading}</h1>
          {club.content.tagline && <p className="mt-1 text-sm text-muted sm:text-base">{club.content.tagline}</p>}
        </header>
      )}

      <nav
        id="club-nav"
        aria-label="Secciones del Club"
        className="sticky top-0 z-[5] border-b border-line bg-surface px-4 py-2"
      >
        <div className="mx-auto flex max-w-2xl gap-1 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id || (t.id === "inicio" && tab === "historia") ? "page" : undefined}
            className={
              "club-focus shrink-0 rounded-full px-4 py-2 text-sm font-medium transition " +
              (tab === t.id || (t.id === "inicio" && tab === "historia") ? "bg-accent-solid text-on-accent" : "text-muted hover:bg-surface-2 hover:text-fg")
            }
          >
            {t.label}
          </button>
        ))}
        </div>
      </nav>

      {tab === "inicio" ? (
        <ClubLanding club={club} tenantSlug={tenantSlug} headingClass={headingClass} access={accessState} me={me} loading={loading} favorites={favorites} preview={preview} track={track} onGo={setTab} onClosingVisible={setClosingVisible} />
      ) : tab === "historia" ? (
        <ClubHistory club={club} headingClass={headingClass} onBack={() => setTab("inicio")} />
      ) : (
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-6 pb-24">
        {!me && identifyForm(
          tab === "coins" ? "tu avance" : tab === "premios" ? "tus premios" : "tus compras"
        )}

        {me && (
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
                {club.surprises.length > 0 && <SurpriseInfo surprises={club.surprises} />}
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
      )}

      {/* Siempre a mano, pero chico: una pastilla flotante, no una barra que tape el contenido. */}
      <Link
        href={`/${tenantSlug}/menu`}
        onClick={() => track("order_start")}
        style={{ bottom: "max(1rem, env(safe-area-inset-bottom))" }}
        className={
          "club-focus fixed left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-accent-solid px-5 py-3 text-sm font-bold text-on-accent shadow-xl ring-2 ring-white transition duration-300 hover:bg-accent-solid-hover active:scale-95 " +
          (tab === "inicio" && closingVisible ? "pointer-events-none translate-y-6 opacity-0" : "opacity-100")
        }
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
        Volver a pedir
      </Link>
    </div>
  );
}
