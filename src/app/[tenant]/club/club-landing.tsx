"use client";

import { createContext, Fragment, useContext, useEffect, useRef } from "react";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import ClubVideo from "@/components/ClubVideo";
import ClubCharacterStage from "./club-stage";
import ClubRibbon from "./club-ribbon";
import NextBenefitCard, { type ClubMeData } from "./club-next-benefit";
import ClubFavorites from "./club-favorites";
import ClubWorld from "./club-world";
import { withAlpha } from "@/components/ClubDialog";
import BlendCoin from "@/components/BlendCoin";
import { clubParagraphs, clubToneColors, plainClubText, readableOn, type ClubContent, type ClubEventType, type ClubFavoriteDTO, type ClubSectionKey, type ClubTone, type ClubToneColors } from "@/lib/club-shared";
import { rewardShort } from "@/lib/loyalty-shared";
import type { PublicClubDTO } from "@/lib/club";
import type { ClubLook, ClubPattern } from "@/lib/club-shared";

// Inicio del Club y su vista de historia. Secciones de ancho completo con fondo oscuro, del color de la marca o
// claro, títulos grandes, accesos tocables a Mis coins / Mis premios / Mis compras, un bloque breve de
// "¿Quiénes somos?" que abre la historia con capítulos, y un cierre de marca. Todo sale del contenido que el
// local carga en el panel; no hay nada escrito para un local en particular. Los colores son propios de cada
// sección (no dependen del tema claro/oscuro de la carta), así la marca se ve igual para todos.

export type ClubTab = "inicio" | "historia" | "coins" | "premios" | "compras";

// Lo que dicen las tarjetas de acceso: con sesión, un resumen; sin sesión, que hay que ingresar.
export interface ClubAccessState {
  loggedIn: boolean;
  coins: string;
  premios: string;
  compras: string;
}

// ¿La vista de historia tiene algo para mostrar? (si no, "¿Quiénes somos?" no ofrece el botón)
export function hasClubHistory(content: ClubContent): boolean {
  const h = content.history;
  return h.chapters.length > 0 || h.moments.length > 0 || !!h.text;
}

// Personaje decorativo: se reparte entre las secciones y flota apenas. Si el local cargó uno solo, se repite.
function Character({ src, className }: { src: string | undefined; className: string }) {
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      className={"club-float pointer-events-none absolute select-none object-contain drop-shadow-xl " + className}
    />
  );
}

// Avisa una sola vez cuando más de la mitad del elemento llegó a verse (para medir qué secciones se abren).
function useOnceVisible(ref: React.RefObject<HTMLElement>, onVisible?: () => void) {
  const done = useRef(false);
  const cb = useRef(onVisible);
  cb.current = onVisible;
  useEffect(() => {
    const el = ref.current;
    if (!el || !onVisible || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!done.current && entries.some((e) => e.isIntersecting)) {
          done.current = true;
          cb.current?.();
          io.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, !!onVisible]);
}

// Trama de fondo del local (la grilla de cuaderno): se dibuja solo sobre las secciones del color de la marca.
const PatternContext = createContext<{ pattern: ClubPattern; look: ClubLook }>({ pattern: "", look: "" });
const GRID_LINES = "rgba(255,255,255,0.5)";

function patternStyle(p: ClubPattern): React.CSSProperties | undefined {
  if (p === "grid") return { backgroundImage: `linear-gradient(${GRID_LINES} 1.5px, transparent 1.5px), linear-gradient(90deg, ${GRID_LINES} 1.5px, transparent 1.5px)`, backgroundSize: "44px 44px" };
  // El enrejado en diagonal del papel de las hamburgueserías.
  if (p === "diamonds") return { backgroundImage: `repeating-linear-gradient(45deg, ${GRID_LINES} 0 2px, transparent 2px 34px), repeating-linear-gradient(-45deg, ${GRID_LINES} 0 2px, transparent 2px 34px)` };
  return undefined;
}

// Mezcla dos colores #RRGGBB (t = cuánto del segundo).
function mixHex(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const m = (i: number) => Math.round(p(a, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, "0");
  return `#${m(0)}${m(1)}${m(2)}`;
}

function Section({
  tone,
  colors,
  children,
  className = "",
  id,
  label,
  onOpen,
  edge,
}: {
  tone: ClubTone;
  colors: Record<ClubTone, ClubToneColors>;
  children: React.ReactNode;
  className?: string;
  id?: string;
  // Nombre de la sección para quien navega con lector de pantalla.
  label?: string;
  // Se mostró (una vez por visita).
  onOpen?: () => void;
  // Algo pegado al borde inferior, de punta a punta (la cinta animada).
  edge?: React.ReactNode;
}) {
  const c = colors[tone];
  const { pattern, look } = useContext(PatternContext);
  const bgPattern = tone === "accent" ? patternStyle(pattern) : undefined;
  // Colores del estilo retro (bordes, sombras duras y fondo de las tarjetas), propios de cada sección.
  const vars = (look === "retro"
    ? {
        "--club-ink": c.fg,
        "--club-pop": tone === "accent" ? "#ffffff" : c.highlight,
        "--club-sh": tone === "accent" ? c.fg : c.highlight,
        "--club-card": tone === "accent" ? colors.light.bg : tone === "light" ? "#ffffff" : mixHex(c.bg, "#ffffff", 0.1),
      }
    : {}) as React.CSSProperties;
  const ref = useRef<HTMLElement>(null);
  useOnceVisible(ref, onOpen);
  return (
    // El filo separa dos secciones seguidas con el mismo fondo (con el Inicio luminoso es lo normal).
    <section ref={ref} id={id} aria-label={label || undefined} style={{
        backgroundColor: c.bg,
        color: c.fg,
        borderTop: `1px solid ${withAlpha(c.fg, 0.1)}`,
        ...bgPattern,
        ...vars,
      }}
      className={"relative overflow-hidden px-6 py-14 sm:py-20 " + className}
    >
      {children}
      {edge && <div className="absolute inset-x-0 bottom-0">{edge}</div>}
    </section>
  );
}

function ToneButton({
  colors,
  tone,
  onClick,
  href,
  children,
  outline = false,
}: {
  colors: Record<ClubTone, ClubToneColors>;
  tone: ClubTone;
  onClick?: () => void;
  href?: string;
  children: React.ReactNode;
  outline?: boolean;
}) {
  const c = colors[tone];
  // Sobre el color de la marca el botón va del color del texto; sobre oscuro o claro, del color de la marca.
  const filledBg = tone === "accent" ? c.fg : c.highlight;
  const ring = { "--club-ring": c.fg } as React.CSSProperties;
  const style = outline
    ? { ...ring, border: `2px solid ${withAlpha(c.fg, 0.45)}`, color: c.fg }
    : { ...ring, backgroundColor: filledBg, color: readableOn(filledBg) };
  const cls = "club-btn club-focus inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-bold transition hover:scale-[1.03] active:scale-95 motion-reduce:transform-none";
  return href ? (
    <Link href={href} onClick={onClick} style={style} className={cls}>
      {children}
    </Link>
  ) : (
    <button type="button" onClick={onClick} style={style} className={cls}>
      {children}
    </button>
  );
}

const Arrow = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

const Lock = () => (
  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 018 0v3" />
  </svg>
);

const GiftIcon = () => (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="8" width="18" height="4" rx="1" />
    <path d="M5 12v8h14v-8M12 8v12M12 8c-2.5 0-4-1-4-2.5S9 3 10.5 3 12 6 12 8zM12 8c2.5 0 4-1 4-2.5S15 3 13.5 3 12 6 12 8z" />
  </svg>
);

const BagIcon = () => (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 8h14l-1 12H6L5 8z" />
    <path d="M9 8V6a3 3 0 016 0v2" />
  </svg>
);

export default function ClubLanding({
  club,
  tenantSlug,
  headingClass,
  access,
  me,
  loading,
  favorites,
  preview,
  track,
  onGo,
  onClosingVisible,
}: {
  club: PublicClubDTO;
  tenantSlug: string;
  // Clase de la tipografía de los títulos (vacía = la de la carta).
  headingClass: string;
  access: ClubAccessState;
  // Lo del cliente identificado (null = sin sesión): alimenta el próximo beneficio.
  me: ClubMeData | null;
  // El cliente se está identificando solo (ya había entrado antes).
  loading: boolean;
  // Favoritos ya resueltos con la carta de hoy.
  favorites: ClubFavoriteDTO[];
  // Vista previa del panel: no mide, y muestra lo que todavía no se ve al público.
  preview: boolean;
  // Avisa qué hizo el visitante (no hace nada en la vista previa).
  track: (type: ClubEventType, target?: string) => void;
  onGo: (tab: ClubTab) => void;
  // Avisa si la sección de cierre (que ya trae su propio botón) está a la vista.
  onClosingVisible?: (visible: boolean) => void;
}) {
  const content: ClubContent = club.content;
  const colors = clubToneColors(content.style, club.accent);
  const H = headingClass;
  const ribbonBg = content.style.ribbonColor || colors.dark.bg;
  const ribbon = (text: string) => <ClubRibbon text={text} bg={ribbonBg} fg={readableOn(ribbonBg)} headingClass={headingClass} trim={content.style.look === "retro"} />;
  const chars = club.characters;
  const char = (i: number) => (chars.length > 0 ? chars[i % chars.length] : undefined);

  const { welcome, about, closing } = content;
  // Sobre el final de la barra: el personaje elegido para la barra o, si no hay, hasta 3 de los de la marca.
  const nextCharacters = content.next.characterUrl ? [content.next.characterUrl] : chars.slice(0, 3);
  const open = (key: string) => () => track("section_open", key);
  const showFavorites = content.favorites.enabled && (favorites.length > 0 || preview);
  const world = content.world;
  const showWorld = world.enabled && !!(world.title || world.text || world.characters.length > 0 || world.news.length > 0 || world.photos.length > 0);
  const showWelcome = welcome.enabled && !!(welcome.headline || welcome.text || welcome.eyebrow);
  // Con personajes cargados y la animación prendida, la portada los muestra como un grupo con vida propia.
  const stage = welcome.animated && chars.length > 0;
  const showAccess = content.access.enabled;
  const showAbout = about.enabled && !!(about.title || about.text || about.imageUrl);
  const closingHasMedia = !!(closing.imageUrl || closing.videoUrl);
  const showClosing = closing.enabled && !!(closing.title || closing.text || closingHasMedia);
  const aboutParagraphs = clubParagraphs(about.text).slice(0, 2);

  const closingRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = closingRef.current;
    if (!el || !onClosingVisible || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => onClosingVisible(entry.isIntersecting), { threshold: 0.4 });
    io.observe(el);
    return () => {
      io.disconnect();
      onClosingVisible(false);
    };
  }, [showClosing, onClosingVisible]);

  useOnceVisible(closingRef, showClosing ? open("closing") : undefined);

  function goBenefits() {
    if (showAccess) document.getElementById("club-accesos")?.scrollIntoView({ behavior: "smooth", block: "start" });
    else onGo("coins");
  }

  const cards: { tab: ClubTab; label: string; text: string; icon: React.ReactNode }[] = [
    { tab: "coins", label: "Mis coins", text: access.coins, icon: <BlendCoin size={30} /> },
    { tab: "premios", label: "Mis premios", text: access.premios, icon: <GiftIcon /> },
    { tab: "compras", label: "Mis compras", text: access.compras, icon: <BagIcon /> },
  ];

  // Cada sección ya resuelta (o `false` si está apagada o vacía); abajo se muestran en el orden que eligió el local.
  const blocks: Record<ClubSectionKey, React.ReactNode> = {
    welcome:
      showWelcome && (
        <Section tone={welcome.tone} colors={colors} className={(stage ? "pb-12 sm:pb-16" : "pb-24 sm:pb-20") + (welcome.ribbon ? " !pb-24 sm:!pb-28" : "")} label="Bienvenida" onOpen={open("welcome")} edge={welcome.ribbon ? ribbon(welcome.ribbon) : undefined}>
          <div className={"mx-auto max-w-5xl" + (stage ? " md:flex md:items-end md:justify-between md:gap-10" : "")}>
            <div className="min-w-0">
              <Reveal>
                {welcome.eyebrow && (
                  <p style={{ color: colors[welcome.tone].highlight }} className="mb-3 text-xs font-bold uppercase tracking-[0.2em]">
                    {welcome.eyebrow}
                  </p>
                )}
                {welcome.headline && <h2 className={H + " max-w-3xl text-4xl font-extrabold leading-[1.05] sm:text-5xl md:text-6xl"}>{welcome.headline}</h2>}
              </Reveal>
              {welcome.text && (
                <Reveal delay={100}>
                  <p style={{ color: colors[welcome.tone].muted }} className="mt-5 max-w-xl whitespace-pre-line text-base leading-relaxed sm:text-lg">
                    {plainClubText(welcome.text)}
                  </p>
                </Reveal>
              )}
              {club.programs.length > 0 && (
                <Reveal delay={160}>
                  <ul className="mt-6 flex flex-wrap gap-2">
                    {club.programs.map((p) => {
                      const reward = rewardShort(p.rewardType, p.rewardValue, true);
                      return (
                        <li key={p.id} style={{ border: `1px solid ${withAlpha(colors[welcome.tone].fg, 0.3)}` }} className="rounded-full px-4 py-2 text-sm font-semibold">
                          {p.name.toLowerCase().includes(reward.toLowerCase()) ? p.name : `${p.name} · ${reward}`}
                        </li>
                      );
                    })}
                  </ul>
                </Reveal>
              )}
              {welcome.buttonLabel && (
                <Reveal delay={220}>
                  <div className="mt-8">
                    <ToneButton colors={colors} tone={welcome.tone} onClick={goBenefits}>
                      {welcome.buttonLabel}
                      <Arrow />
                    </ToneButton>
                  </div>
                </Reveal>
              )}
            </div>
            {stage && (
              <Reveal delay={300}>
                <ClubCharacterStage srcs={chars} />
              </Reveal>
            )}
          </div>
          {!stage && <Character src={char(0)} className="bottom-4 right-3 w-24 sm:right-10 sm:w-40 md:w-48" />}
        </Section>
      ),
    access:
      showAccess && (
        <Section id="club-accesos" tone={content.access.tone} colors={colors} label={content.access.title || "Tu Club"} onOpen={open("access")}>
          <div className="mx-auto max-w-5xl">
            {content.access.title && (
              <Reveal>
                <h2 className={H + " mb-8 text-3xl font-extrabold leading-[1.05] sm:text-4xl"}>{content.access.title}</h2>
              </Reveal>
            )}
            <div className="grid gap-4 md:grid-cols-3">
              {cards.map((c, i) => {
                const t = colors[content.access.tone];
                return (
                  <Reveal key={c.tab} delay={i * 90}>
                    <button
                      type="button"
                      onClick={() => onGo(c.tab)}
                      style={{ border: `1.5px solid ${withAlpha(t.fg, 0.22)}`, backgroundColor: withAlpha(t.fg, 0.05) }}
                      className="club-card club-focus group flex w-full items-center gap-4 rounded-3xl p-5 text-left transition hover:-translate-y-0.5 active:scale-[0.98] motion-reduce:transform-none"
                    >
                      <span style={{ backgroundColor: withAlpha(t.highlight, 0.14), color: t.highlight }} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl">
                        {c.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={H + " block text-xl font-extrabold leading-tight"}>{c.label}</span>
                        <span style={{ color: t.muted }} className="mt-1 flex items-center gap-1.5 text-sm">
                          {!access.loggedIn && <Lock />}
                          {c.text}
                        </span>
                      </span>
                      <span style={{ color: t.highlight }} className="shrink-0 transition group-hover:translate-x-1 motion-reduce:transform-none">
                        <Arrow />
                      </span>
                    </button>
                  </Reveal>
                );
              })}
            </div>
          </div>
        </Section>
      ),
    next:
      content.next.enabled && (
        <Section tone={content.next.tone} colors={colors} label={content.next.title || "Próximo beneficio"} onOpen={open("next")}>
          <div className="mx-auto max-w-5xl">
            {content.next.title && (
              <Reveal>
                <h2 className={H + " mb-8 text-3xl font-extrabold leading-[1.05] sm:text-4xl"}>{content.next.title}</h2>
              </Reveal>
            )}
            <Reveal delay={100} className="max-w-3xl">
              <NextBenefitCard
                programs={club.programs}
                me={me}
                tenantSlug={tenantSlug}
                colors={colors[content.next.tone]}
                dialogColors={colors.light}
                tone={content.next.tone}
                characters={nextCharacters}
                headingClass={H}
                loading={loading}
                onGo={onGo}
              />
            </Reveal>
          </div>
        </Section>
      ),
    favorites:
      showFavorites && (
        <Section tone={content.favorites.tone} colors={colors} label={content.favorites.title || "Favoritos"} onOpen={open("favorites")}>
          <div className="mx-auto max-w-5xl">
            {content.favorites.title && (
              <Reveal>
                <h2 className={H + " mb-8 text-3xl font-extrabold leading-[1.05] sm:text-4xl"}>{content.favorites.title}</h2>
              </Reveal>
            )}
            <Reveal delay={100}>
              <ClubFavorites
                favorites={favorites}
                tenantSlug={tenantSlug}
                colors={colors[content.favorites.tone]}
                headingClass={H}
                preview={preview}
                onPick={(id) => {
                  track("product_click", id);
                  track("order_start");
                }}
              />
            </Reveal>
          </div>
        </Section>
      ),
    about:
      showAbout && (
        <Section tone={about.tone} colors={colors} label={about.title || "Quiénes somos"} onOpen={open("about")}>
          {/* En celular: título, foto, texto y botón, en ese orden. En computadora: texto a la izquierda y foto a la derecha. */}
          <div className={"mx-auto grid max-w-5xl gap-x-12 gap-y-8 " + (about.imageUrl ? "md:grid-cols-2" : "")}>
            <div className="md:col-start-1 md:row-start-1 md:self-end">
              <Reveal>
                {about.eyebrow && (
                  <p style={{ color: colors[about.tone].highlight }} className="mb-3 text-xs font-bold uppercase tracking-[0.2em]">
                    {about.eyebrow}
                  </p>
                )}
                {about.title && <h2 className={H + " text-4xl font-extrabold leading-[1.05] sm:text-5xl"}>{about.title}</h2>}
              </Reveal>
            </div>
            {about.imageUrl && (
              <Reveal variant="zoom" delay={80} className="md:col-start-2 md:row-span-2 md:row-start-1 md:self-center">
                <div className="relative mx-auto w-full max-w-md">
                  <div aria-hidden style={{ backgroundColor: colors[about.tone].highlight }} className="club-offset absolute inset-0 translate-x-3 translate-y-3 rounded-3xl sm:translate-x-4 sm:translate-y-4" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={about.imageUrl} alt={about.imageAlt || about.title} loading="lazy" decoding="async" className="club-photo relative aspect-[4/3] w-full rounded-3xl object-cover md:aspect-[4/5]" />
                </div>
              </Reveal>
            )}
            <div className="md:col-start-1 md:row-start-2 md:self-start">
              {aboutParagraphs.length > 0 && (
                <Reveal delay={100}>
                  <div style={{ color: colors[about.tone].muted }} className="flex flex-col gap-4 text-lg leading-relaxed sm:text-xl">
                    {aboutParagraphs.map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                </Reveal>
              )}
              {about.buttonLabel && hasClubHistory(content) && (
                <Reveal delay={180}>
                  <div className="mt-7">
                    <ToneButton colors={colors} tone={about.tone} onClick={() => onGo("historia")}>
                      {about.buttonLabel}
                      <Arrow />
                    </ToneButton>
                  </div>
                </Reveal>
              )}
            </div>
          </div>
          <Character src={char(1)} className="-bottom-1 right-2 w-20 sm:right-8 sm:w-32" />
        </Section>
      ),
    world:
      showWorld && (
        <Section tone={world.tone} colors={colors} label={world.title || "Mundo del local"} onOpen={open("world")}>
          <div className="mx-auto max-w-5xl">
            {world.title && (
              <Reveal>
                <h2 className={H + " mb-8 text-3xl font-extrabold leading-[1.05] sm:text-4xl"}>{world.title}</h2>
              </Reveal>
            )}
            <ClubWorld world={world} colors={colors[world.tone]} dialogColors={colors.light} tone={world.tone} headingClass={H} preview={preview} />
          </div>
        </Section>
      ),
    closing:
      showClosing && (
        <section
          aria-label={closing.title || "Cierre"}
          style={closingHasMedia ? { backgroundColor: "#000", color: "#fff" } : { backgroundColor: colors[closing.tone].bg, color: colors[closing.tone].fg }}
          className={"relative overflow-hidden px-6 pb-28 pt-24 text-center sm:py-32" + (closing.ribbon ? " !pt-32 sm:!pt-40" : "")}
        >
          {closing.ribbon && <div className="absolute inset-x-0 top-0 z-10">{ribbon(closing.ribbon)}</div>}
          {closing.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={closing.imageUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
          )}
          {closing.videoUrl && <ClubVideo key={closing.videoUrl} src={closing.videoUrl} armOnView />}
          {closingHasMedia && <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/55 to-black/35" />}
          <div ref={closingRef} className="relative mx-auto max-w-2xl">
            <Reveal variant="zoom">
              {closing.title && <h2 className={H + " text-4xl font-extrabold leading-[1.05] sm:text-5xl md:text-6xl"}>{closing.title}</h2>}
              {closing.text && (
                <p style={{ color: closingHasMedia ? "rgba(255,255,255,0.85)" : colors[closing.tone].muted }} className="mt-5 whitespace-pre-line text-lg font-semibold leading-relaxed sm:text-xl">
                  {plainClubText(closing.text)}
                </p>
              )}
              <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
                <ToneButton colors={colors} tone={closingHasMedia ? "dark" : closing.tone} href={`/${tenantSlug}/menu`} onClick={() => track("order_start")}>
                  {closing.buttonLabel || "Volver a pedir"}
                </ToneButton>
                {club.instagramHandle && (
                  <a
                    href={`https://instagram.com/${club.instagramHandle.replace(/^@/, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="club-focus text-sm font-semibold underline underline-offset-4"
                  >
                    Seguinos en Instagram
                  </a>
                )}
              </div>
            </Reveal>
          </div>
        </section>
      ),
  };

  return (
    <PatternContext.Provider value={{ pattern: content.style.pattern, look: content.style.look }}>
      <div data-club-look={content.style.look || undefined}>
        {content.order.map((key) => (
          <Fragment key={key}>{blocks[key]}</Fragment>
        ))}
      </div>
    </PatternContext.Provider>
  );
}

function BackButton({ color, onClick }: { color: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ border: `2px solid ${withAlpha(color, 0.4)}`, color }}
      className="club-focus inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold transition hover:scale-[1.03] active:scale-95 motion-reduce:transform-none"
    >
      <span className="rotate-180">
        <Arrow />
      </span>
      Volver al Inicio
    </button>
  );
}

// Vista secundaria: la historia completa, en capítulos con foto y textos cortos. Siempre con un regreso claro
// al Inicio (arriba y al final).
export function ClubHistory({
  club,
  headingClass,
  onBack,
}: {
  club: PublicClubDTO;
  headingClass: string;
  onBack: () => void;
}) {
  const { history } = club.content;
  const colors = clubToneColors(club.content.style, club.accent);
  const t = colors[history.tone];
  const H = headingClass;
  const chars = club.characters;
  const momentsTone: ClubTone = history.tone === "dark" ? "light" : "dark";
  const endTone: ClubTone = history.moments.length > 0 ? momentsTone : history.tone;

  return (
    <div>
      <Section tone={history.tone} colors={colors} className="pb-24">
        <div className="mx-auto max-w-3xl">
          <div className="mb-8">
            <BackButton color={t.fg} onClick={onBack} />
          </div>
          <Reveal>
            <h2 className={H + " text-4xl font-extrabold leading-[1.05] sm:text-6xl"}>{history.title || "Nuestra historia"}</h2>
            {history.text && (
              <p style={{ color: t.muted }} className="mt-5 whitespace-pre-line text-base leading-relaxed sm:text-lg">
                {plainClubText(history.text)}
              </p>
            )}
          </Reveal>

          {history.chapters.length > 0 && (
            <ol className="relative mt-14">
              <span aria-hidden style={{ backgroundColor: withAlpha(t.fg, 0.18) }} className="absolute bottom-2 left-[11px] top-2 w-0.5 -translate-x-1/2 md:left-1/2" />
              {history.chapters.map((it, i) => (
                <li key={i} className="relative pb-14 pl-10 last:pb-0 md:grid md:grid-cols-2 md:gap-16 md:pl-0">
                  <span aria-hidden style={{ backgroundColor: t.highlight, borderColor: t.bg }} className="absolute left-[11px] top-1.5 h-[22px] w-[22px] -translate-x-1/2 rounded-full border-4 md:left-1/2" />
                  <Reveal className={i % 2 === 0 ? "md:col-start-1 md:text-right" : "md:col-start-2"}>
                    {it.label && (
                      <p style={{ color: t.highlight }} className={H + " text-sm font-extrabold uppercase tracking-[0.2em]"}>
                        {it.label}
                      </p>
                    )}
                    {it.title && <h3 className={H + " mt-1 text-3xl font-extrabold leading-tight sm:text-4xl"}>{it.title}</h3>}
                    {it.text && (
                      <p style={{ color: t.muted }} className="mt-2 whitespace-pre-line text-base leading-relaxed">
                        {plainClubText(it.text)}
                      </p>
                    )}
                    {it.imageUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={it.imageUrl} alt={it.imageAlt || it.title} loading="lazy" decoding="async" className="mt-4 aspect-[4/3] w-full rounded-2xl object-cover" />
                    )}
                  </Reveal>
                </li>
              ))}
            </ol>
          )}
        </div>
        {chars.length > 0 && <Character src={chars[0]} className="right-2 top-3 w-20 sm:right-8 sm:top-6 sm:w-32" />}
      </Section>

      {history.moments.length > 0 && (
        <Section tone={momentsTone} colors={colors} className="px-0 sm:px-6">
          <div className="mx-auto max-w-5xl">
            {history.momentsTitle && (
              <Reveal>
                <h2 className={H + " mb-8 px-6 text-center text-4xl font-extrabold leading-[1.05] sm:px-0 sm:text-5xl"}>{history.momentsTitle}</h2>
              </Reveal>
            )}
            <div className="flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 pb-2 [scrollbar-width:none] sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 md:grid-cols-3 [&::-webkit-scrollbar]:hidden">
              {history.moments.map((m, i) => (
                <Reveal key={i} variant="zoom" delay={i * 70} className="w-[78%] shrink-0 snap-center sm:w-auto">
                  <figure className="relative aspect-[4/5] overflow-hidden rounded-3xl">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.imageUrl} alt={m.caption} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    {m.caption && (
                      <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-4 pb-4 pt-12 text-sm font-semibold text-white">
                        {m.caption}
                      </figcaption>
                    )}
                  </figure>
                </Reveal>
              ))}
            </div>
          </div>
        </Section>
      )}

      <section style={{ backgroundColor: colors[endTone].bg }} className="flex justify-center px-6 pb-28 pt-6">
        <BackButton color={colors[endTone].fg} onClick={onBack} />
      </section>
    </div>
  );
}
