"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ClubDialog, { dialogPrimary, withAlpha } from "@/components/ClubDialog";
import type { LoyaltyRewardDTO } from "@/lib/loyalty-shared";
import { COINS_NOTE, programConditionsText, programRuleText, rewardShort } from "@/lib/loyalty-shared";
import type { PanelProgram, PendingEntry, ProgressEntry } from "@/components/LoyaltyBars";
import { readableOn, type ClubMovementDTO, type ClubToneColors } from "@/lib/club-shared";
import { earnedText, gainedText, goalText, missingText, movementText, pendingText, pickNextBenefit } from "@/lib/club-next";
import { fmtDay } from "@/lib/billing-shared";
import type { ClubTab } from "./club-landing";

// "Próximo beneficio" del Inicio del Club: una barra de avance con los personajes de la marca esperando sobre el
// final de la barra (la meta). Muestra lo que lleva, la meta, el porcentaje y cuánto falta; al sumar coins se
// anima (contador, barra y mensaje); al llegar a la meta pasa a "premio desbloqueado"; al tocar la barra se abre el
// detalle con las reglas, las condiciones de canje y los últimos movimientos. Los números vienen de Fidelización
// (nunca se calculan ni se inventan acá) y sin sesión o sin programas se muestra un estado vacío, no un objetivo.

export interface ClubMeData {
  progress: ProgressEntry[];
  pending: PendingEntry[];
  rewards: LoyaltyRewardDTO[];
  movements: ClubMovementDTO[];
}

const ANIMATION_MS = 900;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

// Lo último que el cliente vio de su avance (en este navegador), para saber si sumó desde la última vez.
function readSeen(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
function writeSeen(key: string, value: number) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Sin almacenamiento (ventana privada, bloqueado): la animación de entrada igual funciona.
  }
}

export default function NextBenefitCard({
  programs,
  me,
  tenantSlug,
  colors,
  dialogColors,
  tone,
  characters,
  headingClass,
  loading,
  onGo,
}: {
  programs: PanelProgram[];
  me: ClubMeData | null;
  tenantSlug: string;
  // Colores de la sección donde está la tarjeta y de la ventana de detalle (siempre sobre fondo claro).
  colors: ClubToneColors;
  dialogColors: ClubToneColors;
  tone: "dark" | "accent" | "light";
  // Personajes de la marca que esperan sobre el final de la barra (vacío = solo la barra).
  characters: string[];
  headingClass: string;
  // El cliente se está identificando solo (ya había entrado antes): se muestra un aviso en vez de pedirle que ingrese.
  loading: boolean;
  onGo: (tab: ClubTab) => void;
}) {
  const benefit = useMemo(() => pickNextBenefit(programs, me), [programs, me]);
  const p = benefit.program;
  const hasBar = benefit.state !== "empty" && benefit.state !== "guest" && p !== null;

  const rootRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [shownPct, setShownPct] = useState(0);
  const [shownEarned, setShownEarned] = useState(0);
  const [gain, setGain] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined" || prefersReducedMotion()) {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.35 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Anima el avance cuando la tarjeta se ve (y cuando cambia lo que lleva el cliente): la primera vez desde cero y,
  // si sumó desde la última visita, desde donde había quedado, con el mensaje de lo que sumó.
  const programId = p?.id ?? "";
  const target = benefit.earned;
  const targetPct = benefit.pct;
  useEffect(() => {
    if (!hasBar || !visible || !p) return;
    const key = `blend-club-progress:${tenantSlug}:${programId}`;
    const seen = readSeen(key);
    const gained = seen !== null && target > seen + 0.0001 && benefit.state !== "done";
    const from = gained ? seen : 0;
    writeSeen(key, target);
    let raf = 0;
    let msgTimer: ReturnType<typeof setTimeout> | undefined;
    if (gained) {
      setGain(gainedText(p, target - seen));
      msgTimer = setTimeout(() => setGain(null), 7000);
    }
    if (prefersReducedMotion()) {
      setShownEarned(target);
      setShownPct(targetPct);
    } else {
      const fromPct = gained && benefit.goal > 0 ? Math.min(100, (from / benefit.goal) * 100) : 0;
      setShownEarned(from);
      setShownPct(fromPct);
      // Un cuadro después, para que la barra y el personaje recorran el camino en vez de aparecer ya puestos.
      const startAt = performance.now() + 60;
      const tick = (now: number) => {
        const k = Math.max(0, Math.min(1, (now - startAt) / ANIMATION_MS));
        const eased = 1 - Math.pow(1 - k, 3);
        setShownEarned(from + (target - from) * eased);
        setShownPct(fromPct + (targetPct - fromPct) * eased);
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (msgTimer) clearTimeout(msgTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasBar, visible, programId, target, targetPct, tenantSlug]);

  const buttonBg = tone === "accent" ? colors.fg : colors.highlight;
  const pill = "inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold transition hover:scale-[1.03] active:scale-95 motion-reduce:transform-none club-focus";
  const pillStyle = { backgroundColor: buttonBg, color: readableOn(buttonBg), "--club-ring": colors.fg } as React.CSSProperties;
  const cardStyle = { border: `1.5px solid ${withAlpha(colors.fg, 0.22)}`, backgroundColor: withAlpha(colors.fg, 0.07) };

  // --- Sin programas: estado vacío, sin inventar objetivos --------------------------------------------------
  if (benefit.state === "empty" || !p) {
    return (
      <div ref={rootRef} style={cardStyle} className="club-card rounded-3xl p-6">
        <p className={headingClass + " text-xl font-extrabold"}>Todavía no hay beneficios para sumar</p>
        <p style={{ color: colors.muted }} className="mt-1 text-sm">
          Cuando el local active uno, vas a ver acá cuánto te falta para llegar.
        </p>
      </div>
    );
  }

  const reward = rewardShort(p.rewardType, p.rewardValue, true);
  const guest = benefit.state === "guest";
  const waiting = guest && loading;
  const unlocked = benefit.state === "unlocked";
  const done = benefit.state === "done";
  const pctRounded = Math.round(shownPct);
  const trackColor = withAlpha(colors.fg, 0.18);
  const fillColor = colors.highlight;
  const pendingColor = withAlpha(colors.fg, 0.38);
  const summary = guest
    ? "Ingresá para ver tu avance."
    : unlocked
      ? `¡Premio desbloqueado! ${benefit.rewardLabel ?? reward}.`
      : done
        ? "¡Completaste el programa!"
        : `${earnedText(p, benefit.earned)} de ${goalText(p, benefit.goal)}, ${Math.round(benefit.pct)}%, ${missingText(p, benefit.earned, benefit.goal)}.`;

  return (
    <div ref={rootRef} style={cardStyle} className="club-card rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className={headingClass + " text-xl font-extrabold leading-tight"}>{p.name}</p>
        <p style={{ color: colors.muted }} className="text-sm font-semibold">
          Premio: {reward}
        </p>
      </div>

      {/* La barra entera es un botón: al tocarla se abre el detalle. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Tu avance. ${summary} Tocá para ver el detalle.`}
        className="relative mt-4 block w-full rounded-2xl pb-1 pt-12 text-left club-focus sm:pt-14"
      >
        <span aria-hidden className="relative block">
          {/* Los personajes esperan parados sobre el final de la barra, donde está la meta. */}
          {characters.length > 0 && (
            <span className="pointer-events-none absolute bottom-full right-1 mb-0.5 flex items-end -space-x-2">
              {characters.map((src, i) => (
                // El rebote (premio desbloqueado) va en el contenedor y el respirar en la imagen: son dos `transform` distintos.
                <span
                  key={src + i}
                  style={{ animationDelay: `${i * 150}ms` }}
                  className={"block h-12 w-12 sm:h-14 sm:w-14 " + (unlocked ? "motion-safe:animate-bounce" : "")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={{ "--cs-breathe": `${3.6 + i * 0.5}s`, "--cs-delay": `${-i * 1.3}s` } as React.CSSProperties}
                    className="club-stage-breathe h-full w-full select-none object-contain drop-shadow-md"
                  />
                </span>
              ))}
            </span>
          )}
          <span style={{ backgroundColor: trackColor }} className="flex h-4 overflow-hidden rounded-full">
            {!guest && <span style={{ width: `${shownPct}%`, backgroundColor: fillColor }} className="block h-full" />}
            {!guest && !unlocked && !done && visible && (
              <span style={{ width: `${benefit.pendingPct}%`, backgroundColor: pendingColor }} className="block h-full transition-[width] duration-700 motion-reduce:transition-none" />
            )}
          </span>
        </span>
      </button>

      <div className="mt-3" aria-live="polite">
        {gain && (
          <p style={{ backgroundColor: withAlpha(colors.fg, 0.12) }} className="mb-2 inline-block rounded-full px-3 py-1 text-sm font-bold motion-safe:animate-pulse">
            {gain}
          </p>
        )}
        {waiting ? (
          <p style={{ color: colors.muted }} className="text-sm">
            Cargando tu avance…
          </p>
        ) : guest ? (
          <p style={{ color: colors.muted }} className="text-sm">
            Ingresá con tu teléfono y tu email para ver cuánto te falta.
          </p>
        ) : unlocked ? (
          <p className="text-base font-bold">¡Premio desbloqueado! Tenés {benefit.rewardLabel ?? reward} para usar en tu próximo pedido.</p>
        ) : done ? (
          <p className="text-base font-bold">¡Completaste el programa!</p>
        ) : benefit.state === "start" ? (
          <p style={{ color: colors.muted }} className="text-sm">
            Todavía no sumaste. Con tu próximo pedido arrancás: la meta son {goalText(p, benefit.goal)}.
          </p>
        ) : (
          <>
            <p className="flex flex-wrap items-baseline gap-x-2 text-base font-bold">
              <span>
                {earnedText(p, shownEarned)} de {goalText(p, benefit.goal)}
              </span>
              <span style={{ color: colors.muted }} className="font-semibold">
                · {pctRounded}% · {missingText(p, benefit.earned, benefit.goal)}
              </span>
            </p>
            {benefit.pendingUnits > 0 && (
              <p style={{ color: colors.muted }} className="mt-0.5 text-xs">
                {pendingText(p, benefit.pendingUnits)} pendientes: se suman cuando se entrega tu pedido.
              </p>
            )}
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {guest && !waiting ? (
          <button type="button" onClick={() => onGo("coins")} style={pillStyle} className={pill}>
            Ingresar para ver mi avance
          </button>
        ) : unlocked ? (
          <button type="button" onClick={() => onGo("premios")} style={pillStyle} className={pill}>
            Ver mis premios
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="text-sm font-semibold underline underline-offset-4 club-focus"
        >
          Cómo funciona
        </button>
      </div>

      {open && (
        <BenefitDetail
          program={p}
          programs={programs}
          me={me}
          headingClass={headingClass}
          colors={dialogColors}
          onClose={() => setOpen(false)}
          onGo={(tab) => {
            setOpen(false);
            onGo(tab);
          }}
        />
      )}
    </div>
  );
}

// El detalle del beneficio: qué se gana, cómo se suma, cómo se canjea y los últimos movimientos.
function BenefitDetail({
  program: p,
  programs,
  me,
  headingClass,
  colors,
  onClose,
  onGo,
}: {
  program: PanelProgram;
  programs: PanelProgram[];
  me: ClubMeData | null;
  headingClass: string;
  colors: ClubToneColors;
  onClose: () => void;
  onGo: (tab: ClubTab) => void;
}) {
  const movements = me?.movements ?? [];
  const label = "text-xs font-bold uppercase tracking-[0.18em]";
  return (
    <ClubDialog
      title={p.name}
      headingClass={headingClass}
      colors={colors}
      onClose={onClose}
      footer={
        <button type="button" onClick={() => onGo("coins")} style={dialogPrimary(colors)} className="club-focus rounded-full px-5 py-2.5 text-sm font-bold">
          Ver mis coins
        </button>
      }
    >
      <p style={{ color: colors.highlight }} className="mt-1 text-sm font-bold">
        Premio: {rewardShort(p.rewardType, p.rewardValue, true)}
      </p>

      <h4 className={label + " mt-5"} style={{ color: colors.muted }}>
        Cómo se suma
      </h4>
      <p className="mt-1 text-sm leading-relaxed">{programRuleText(p, true)}</p>

      <h4 className={label + " mt-5"} style={{ color: colors.muted }}>
        Cómo se canjea
      </h4>
      <p className="mt-1 text-sm leading-relaxed">{programConditionsText(p, true)}</p>
      <p style={{ color: colors.muted }} className="mt-1 text-xs">
        {COINS_NOTE}
      </p>

      <h4 className={label + " mt-5"} style={{ color: colors.muted }}>
        Movimientos recientes
      </h4>
      {!me ? (
        <p style={{ color: colors.muted }} className="mt-1 text-sm">
          Ingresá con tu teléfono y tu email para ver tus movimientos.
        </p>
      ) : movements.length === 0 ? (
        <p style={{ color: colors.muted }} className="mt-1 text-sm">
          Todavía no hay movimientos. Se van a ver acá cuando sumes con un pedido.
        </p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {movements.slice(0, 5).map((m) => (
            <li key={m.id} style={{ border: `1px solid ${withAlpha(colors.fg, 0.14)}` }} className="rounded-xl px-3 py-2 text-sm">
              <span className="font-semibold">{movementText(m, programs)}</span>
              <span style={{ color: colors.muted }} className="block text-xs">
                {fmtDay(m.createdAt)}
                {m.orderNumber ? ` · Pedido #${m.orderNumber}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </ClubDialog>
  );
}
