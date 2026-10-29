"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import BlendCoin from "@/components/BlendCoin";
import { clubToneColors, readableOn, type ClubContent, type ClubTone, type ClubToneColors } from "@/lib/club-shared";
import { rewardShort } from "@/lib/loyalty-shared";
import type { PublicClubDTO } from "@/lib/club";

// Landing de "Inicio" del Club: secciones de ancho completo con fondo oscuro, del color de la marca o
// claro, títulos grandes, fotos protagonistas, línea de tiempo, personajes decorativos y la conexión con
// Mis coins y Mis premios. Todo sale del contenido que el local carga en el panel; no hay nada escrito para
// un local en particular. Los colores son propios de cada sección (no dependen del tema claro/oscuro de la
// carta), así la marca se ve igual para todos.

type Tab = "inicio" | "coins" | "premios" | "compras";

function withAlpha(color: string, alpha: number): string {
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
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

function Section({
  tone,
  colors,
  children,
  className = "",
}: {
  tone: ClubTone;
  colors: Record<ClubTone, ClubToneColors>;
  children: React.ReactNode;
  className?: string;
}) {
  const c = colors[tone];
  return (
    <section style={{ backgroundColor: c.bg, color: c.fg }} className={"relative overflow-hidden px-6 py-16 sm:py-20 " + className}>
      {children}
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
  const style = outline
    ? { border: `2px solid ${withAlpha(c.fg, 0.45)}`, color: c.fg }
    : { backgroundColor: filledBg, color: readableOn(filledBg) };
  const cls = "inline-flex items-center justify-center rounded-full px-6 py-3 text-sm font-bold transition hover:scale-[1.03] active:scale-95 motion-reduce:transform-none";
  return href ? (
    <Link href={href} style={style} className={cls}>
      {children}
    </Link>
  ) : (
    <button type="button" onClick={onClick} style={style} className={cls}>
      {children}
    </button>
  );
}

export default function ClubLanding({
  club,
  tenantSlug,
  headingClass,
  onGo,
  onClosingVisible,
}: {
  club: PublicClubDTO;
  tenantSlug: string;
  // Clase de la tipografía de los títulos (vacía = la de la carta).
  headingClass: string;
  onGo: (tab: Tab) => void;
  // Avisa si la sección de cierre (que ya trae su propio botón) está a la vista.
  onClosingVisible?: (visible: boolean) => void;
}) {
  const content: ClubContent = club.content;
  const colors = clubToneColors(content.style, club.accent);
  const H = headingClass;
  const chars = club.characters;
  const char = (i: number) => (chars.length > 0 ? chars[i % chars.length] : undefined);

  const { intro, timeline, moments, benefits, closing } = content;
  const showIntro = !!(intro.headline || intro.text || intro.eyebrow || intro.imageUrl);
  const showTimeline = timeline.items.length > 0;
  const showMoments = moments.items.length > 0;
  const showBenefits = benefits.enabled && (!!benefits.title || !!benefits.text || benefits.items.length > 0 || club.programs.length > 0);
  const showClosing = closing.enabled;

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

  return (
    <div>
      {showIntro && (
        <Section tone={intro.tone} colors={colors} className="pb-28 sm:pb-24">
          <div className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-2">
            <div>
              <Reveal>
                {intro.eyebrow && (
                  <p style={{ color: colors[intro.tone].highlight }} className="mb-3 text-xs font-bold uppercase tracking-[0.2em]">
                    {intro.eyebrow}
                  </p>
                )}
                <h2 className={H + " text-4xl font-extrabold leading-[1.05] sm:text-5xl md:text-6xl"}>
                  {intro.headline || "Nuestra historia"}
                </h2>
              </Reveal>
              {intro.text && (
                <Reveal delay={120}>
                  <p style={{ color: colors[intro.tone].muted }} className="mt-6 whitespace-pre-line text-base leading-relaxed sm:text-lg">
                    {intro.text}
                  </p>
                </Reveal>
              )}
            </div>
            {intro.imageUrl && (
              <Reveal variant="zoom" delay={80}>
                <div className="relative mx-auto w-full max-w-md">
                  <div
                    aria-hidden
                    style={{ backgroundColor: colors[intro.tone].highlight }}
                    className="absolute inset-0 translate-x-3 translate-y-3 rounded-3xl sm:translate-x-4 sm:translate-y-4"
                  />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={intro.imageUrl} alt="" loading="lazy" decoding="async" className="relative aspect-square w-full rounded-3xl object-cover md:aspect-[4/5]" />
                </div>
              </Reveal>
            )}
          </div>
          <Character src={char(0)} className="bottom-5 right-3 w-28 sm:right-10 sm:w-44 md:w-52" />
        </Section>
      )}

      {showTimeline && (
        <Section tone={timeline.tone} colors={colors} className="pb-24">
          <div className="mx-auto max-w-3xl">
            <Reveal>
              <h2 className={H + " mb-12 text-center text-4xl font-extrabold leading-[1.05] sm:text-5xl"}>{timeline.title || "Nuestra historia"}</h2>
            </Reveal>
            <ol className="relative">
              <span aria-hidden style={{ backgroundColor: withAlpha(colors[timeline.tone].fg, 0.18) }} className="absolute bottom-2 left-[11px] top-2 w-0.5 -translate-x-1/2 md:left-1/2" />
              {timeline.items.map((it, i) => (
                <li key={i} className="relative pb-12 pl-10 last:pb-0 md:grid md:grid-cols-2 md:gap-16 md:pl-0">
                  <span
                    aria-hidden
                    style={{ backgroundColor: colors[timeline.tone].highlight, borderColor: colors[timeline.tone].bg }}
                    className="absolute left-[11px] top-1.5 h-[22px] w-[22px] -translate-x-1/2 rounded-full border-4 md:left-1/2"
                  />
                  <Reveal className={i % 2 === 0 ? "md:col-start-1 md:text-right" : "md:col-start-2"} delay={i % 2 === 0 ? 0 : 60}>
                    {it.year && (
                      <p style={{ color: colors[timeline.tone].highlight }} className={H + " text-4xl font-extrabold leading-none sm:text-5xl"}>
                        {it.year}
                      </p>
                    )}
                    {it.title && <h3 className="mt-2 text-xl font-bold">{it.title}</h3>}
                    {it.text && (
                      <p style={{ color: colors[timeline.tone].muted }} className="mt-2 whitespace-pre-line text-sm leading-relaxed sm:text-base">
                        {it.text}
                      </p>
                    )}
                    {it.imageUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={it.imageUrl} alt="" loading="lazy" decoding="async" className="mt-4 aspect-[4/3] w-full rounded-2xl object-cover" />
                    )}
                  </Reveal>
                </li>
              ))}
            </ol>
          </div>
          <Character src={char(1)} className="right-2 top-3 w-20 sm:right-8 sm:top-6 sm:w-32" />
        </Section>
      )}

      {showMoments && (
        <Section tone={moments.tone} colors={colors} className="px-0 sm:px-6">
          <div className="mx-auto max-w-5xl">
            {moments.title && (
              <Reveal>
                <h2 className={H + " mb-10 px-6 text-center text-4xl font-extrabold leading-[1.05] sm:px-0 sm:text-5xl"}>{moments.title}</h2>
              </Reveal>
            )}
            <div className="flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 pb-2 [scrollbar-width:none] sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 md:grid-cols-3 [&::-webkit-scrollbar]:hidden">
              {moments.items.map((m, i) => (
                <Reveal key={i} variant="zoom" delay={i * 70} className="w-[78%] shrink-0 snap-center sm:w-auto">
                  <figure className="relative aspect-[4/5] overflow-hidden rounded-3xl">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.imageUrl} alt={m.caption} loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-700 hover:scale-105 motion-reduce:transform-none" />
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

      {showBenefits && (
        <Section tone={benefits.tone} colors={colors} className="pb-28">
          <div className="mx-auto max-w-5xl">
            <Reveal>
              <div className="flex items-center gap-3">
                <BlendCoin size={34} />
                <p style={{ color: colors[benefits.tone].highlight }} className="text-xs font-bold uppercase tracking-[0.2em]">
                  Beneficios del Club
                </p>
              </div>
              {benefits.title && <h2 className={H + " mt-4 text-4xl font-extrabold leading-[1.05] sm:text-5xl md:text-6xl"}>{benefits.title}</h2>}
              {benefits.text && (
                <p style={{ color: colors[benefits.tone].muted }} className="mt-5 max-w-2xl whitespace-pre-line text-base leading-relaxed sm:text-lg">
                  {benefits.text}
                </p>
              )}
            </Reveal>

            {benefits.items.length > 0 && (
              <div className="mt-10 grid gap-4 md:grid-cols-3">
                {benefits.items.map((b, i) => (
                  <Reveal key={i} delay={i * 100}>
                    <div style={{ border: `1px solid ${withAlpha(colors[benefits.tone].fg, 0.2)}`, backgroundColor: withAlpha(colors[benefits.tone].fg, 0.06) }} className="h-full rounded-3xl p-6">
                      <p style={{ color: colors[benefits.tone].highlight }} className={H + " text-5xl font-extrabold leading-none"}>
                        {String(i + 1).padStart(2, "0")}
                      </p>
                      {b.title && <h3 className="mt-4 text-xl font-bold">{b.title}</h3>}
                      {b.text && (
                        <p style={{ color: colors[benefits.tone].muted }} className="mt-2 text-sm leading-relaxed sm:text-base">
                          {b.text}
                        </p>
                      )}
                    </div>
                  </Reveal>
                ))}
              </div>
            )}

            {club.programs.length > 0 && (
              <Reveal delay={120}>
                <ul className="mt-6 flex flex-wrap gap-2">
                  {club.programs.map((p) => (
                    <li
                      key={p.id}
                      style={{ border: `1px solid ${withAlpha(colors[benefits.tone].fg, 0.3)}` }}
                      className="rounded-full px-4 py-2 text-sm font-semibold"
                    >
                      {p.name.toLowerCase().includes(rewardShort(p.rewardType, p.rewardValue, true).toLowerCase()) ? p.name : `${p.name} · ${rewardShort(p.rewardType, p.rewardValue, true)}`}
                    </li>
                  ))}
                </ul>
              </Reveal>
            )}

            <Reveal delay={160}>
              <div className="mt-8 flex flex-wrap gap-3">
                <ToneButton colors={colors} tone={benefits.tone} onClick={() => onGo("coins")}>
                  Ver mis coins
                </ToneButton>
                <ToneButton colors={colors} tone={benefits.tone} outline onClick={() => onGo("premios")}>
                  Ver mis premios
                </ToneButton>
              </div>
            </Reveal>
          </div>
          <Character src={char(2)} className="bottom-4 right-2 w-28 sm:right-12 sm:w-40" />
        </Section>
      )}

      {showClosing && (
        <Section tone={closing.tone} colors={colors} className="pb-28 text-center">
          <div ref={closingRef} className="mx-auto max-w-2xl">
            <Reveal variant="zoom">
              {club.iconUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={club.iconUrl} alt="" loading="lazy" decoding="async" className="mx-auto mb-6 h-16 w-16 rounded-2xl object-cover" />
              )}
              {closing.title && <h2 className={H + " text-4xl font-extrabold leading-[1.05] sm:text-5xl md:text-6xl"}>{closing.title}</h2>}
              {closing.text && (
                <p style={{ color: colors[closing.tone].muted }} className="mt-5 whitespace-pre-line text-base leading-relaxed sm:text-lg">
                  {closing.text}
                </p>
              )}
              <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
                <ToneButton colors={colors} tone={closing.tone} href={`/${tenantSlug}/menu`}>
                  {closing.buttonLabel || "Volver a pedir"}
                </ToneButton>
                {club.instagramHandle && (
                  <a
                    href={`https://instagram.com/${club.instagramHandle.replace(/^@/, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold underline underline-offset-4"
                  >
                    Seguinos en Instagram
                  </a>
                )}
              </div>
            </Reveal>
          </div>
        </Section>
      )}
    </div>
  );
}
