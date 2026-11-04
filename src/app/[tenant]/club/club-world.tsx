"use client";

import { useState } from "react";
import Link from "next/link";
import ClubDialog, { withAlpha } from "@/components/ClubDialog";
import Reveal from "@/components/Reveal";
import { clubToday, isClubNewsLive, plainClubText, readableOn, type ClubCharacterCard, type ClubContent, type ClubNews, type ClubToneColors } from "@/lib/club-shared";

// Mundo del local: los personajes de la marca (se tocan y abren su ficha), las novedades que el local publica y las
// fotos del local. Todo sale de lo que el local carga en el panel. Una novedad solo se ve si está publicada y su
// fecha ya llegó; en la vista previa del panel se ven todas, marcadas, para poder armarlas antes de publicarlas.

// "2026-10-30" -> "30/10/2026"
function fmtClubDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

export default function ClubWorld({
  world,
  colors,
  dialogColors,
  tone,
  headingClass,
  preview,
}: {
  world: ClubContent["world"];
  colors: ClubToneColors;
  dialogColors: ClubToneColors;
  tone: "dark" | "accent" | "light";
  headingClass: string;
  preview: boolean;
}) {
  const [open, setOpen] = useState<ClubCharacterCard | null>(null);
  const today = clubToday();
  const news = preview ? world.news : world.news.filter((n) => isClubNewsLive(n, today));
  const buttonBg = tone === "accent" ? colors.fg : colors.highlight;

  return (
    <>
      {world.text && (
        <Reveal delay={60}>
          <p style={{ color: colors.muted }} className="-mt-3 mb-8 max-w-2xl whitespace-pre-line text-base leading-relaxed sm:text-lg">
            {plainClubText(world.text)}
          </p>
        </Reveal>
      )}

      {world.characters.length > 0 && (
        <ul className="mb-10 flex flex-wrap gap-4" aria-label="Personajes">
          {world.characters.map((c, i) => {
            const inner = (
              <>
                <span style={{ backgroundColor: tone === "accent" ? "rgba(255,255,255,0.94)" : withAlpha(colors.fg, 0.08) }} className="club-medal flex h-28 w-28 items-center justify-center overflow-hidden rounded-full sm:h-32 sm:w-32">
                  {c.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.imageUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain p-2 transition duration-300 group-hover:scale-110 motion-reduce:transform-none" />
                  )}
                </span>
                <span className={headingClass + " mt-2 block text-center text-base font-extrabold leading-tight"}>{c.name}</span>
              </>
            );
            return (
              <li key={i} className="w-28 sm:w-32">
                {c.text ? (
                  <Reveal delay={i * 60}>
                    <button type="button" onClick={() => setOpen(c)} aria-haspopup="dialog" aria-label={`${c.name}: ver su ficha`} className="club-focus group block w-full rounded-2xl text-left">
                      {inner}
                    </button>
                  </Reveal>
                ) : (
                  <Reveal delay={i * 60}>
                    <div className="group block w-full">{inner}</div>
                  </Reveal>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {news.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {news.map((n, i) => (
            <Reveal key={i} delay={i * 80}>
              <NewsCard news={n} colors={colors} buttonBg={buttonBg} headingClass={headingClass} today={today} preview={preview} />
            </Reveal>
          ))}
        </div>
      )}

      {world.photos.length > 0 && (
        <div className="mt-10">
          {world.photosTitle && (
            <Reveal>
              <h3 className={headingClass + " mb-4 text-2xl font-extrabold leading-tight"}>{world.photosTitle}</h3>
            </Reveal>
          )}
          <div
            role="region"
            aria-label={world.photosTitle || "Fotos del local"}
            tabIndex={0}
            className="club-focus -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 py-3 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 md:grid-cols-3 [&::-webkit-scrollbar]:hidden"
          >
            {world.photos.map((m, i) => (
              <Reveal key={i} variant="zoom" delay={i * 70} className="w-[72%] shrink-0 snap-center sm:w-auto">
                {/* Foto con marco blanco y un leve giro alternado, como una foto impresa pegada en la pared. */}
                <figure style={{ transform: `rotate(${i % 2 === 0 ? -1.5 : 1.5}deg)` }} className="club-photo relative aspect-[4/5] overflow-hidden rounded-md border-[6px] border-white shadow-xl">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.imageUrl} alt={m.caption} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  {m.caption && (
                    <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-4 pb-4 pt-12 text-sm font-semibold text-white">{m.caption}</figcaption>
                  )}
                </figure>
              </Reveal>
            ))}
          </div>
        </div>
      )}

      {open && (
        <ClubDialog title={open.name} headingClass={headingClass} colors={dialogColors} onClose={() => setOpen(null)}>
          {open.imageUrl && (
            <div style={{ backgroundColor: withAlpha(dialogColors.fg, 0.06) }} className="mt-4 flex justify-center rounded-2xl p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={open.imageUrl} alt={open.name} className="h-48 w-auto max-w-full object-contain" />
            </div>
          )}
          <p className="mt-4 whitespace-pre-line text-base leading-relaxed">{plainClubText(open.text)}</p>
        </ClubDialog>
      )}
    </>
  );
}

function NewsCard({
  news: n,
  colors,
  buttonBg,
  headingClass,
  today,
  preview,
}: {
  news: ClubNews;
  colors: ClubToneColors;
  buttonBg: string;
  headingClass: string;
  today: string;
  preview: boolean;
}) {
  const live = isClubNewsLive(n, today);
  const external = /^https:/i.test(n.linkUrl);
  const buttonStyle = { backgroundColor: buttonBg, color: readableOn(buttonBg) };
  const buttonCls = "club-btn club-focus mt-4 inline-flex w-fit items-center rounded-full px-5 py-2.5 text-sm font-bold transition hover:scale-[1.03] active:scale-95 motion-reduce:transform-none";
  return (
    <article style={{ border: `1.5px solid ${withAlpha(colors.fg, 0.22)}`, backgroundColor: withAlpha(colors.fg, 0.05) }} className="club-card flex h-full flex-col overflow-hidden rounded-3xl">
      {n.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={n.imageUrl} alt={n.title} loading="lazy" decoding="async" className="aspect-[16/9] w-full object-cover" />
      )}
      <div className="flex flex-1 flex-col p-5">
        <p style={{ color: colors.muted }} className="text-xs font-bold uppercase tracking-[0.16em]">
          {n.publishAt ? fmtClubDate(n.publishAt) : "Novedad"}
          {preview && !live && (
            <span style={{ backgroundColor: withAlpha(colors.fg, 0.15) }} className="ml-2 rounded-full px-2 py-0.5 normal-case tracking-normal">
              {n.status === "draft" ? "Borrador: no se ve" : "Programada: todavía no se ve"}
            </span>
          )}
        </p>
        {n.title && <h3 className={headingClass + " mt-1 text-xl font-extrabold leading-tight"}>{n.title}</h3>}
        {n.text && (
          <p style={{ color: colors.muted }} className="mt-2 whitespace-pre-line text-sm leading-relaxed">
            {plainClubText(n.text)}
          </p>
        )}
        {n.linkUrl && n.buttonLabel &&
          (external ? (
            <a href={n.linkUrl} target="_blank" rel="noreferrer noopener" style={buttonStyle} className={buttonCls}>
              {n.buttonLabel}
            </a>
          ) : (
            <Link href={n.linkUrl} style={buttonStyle} className={buttonCls}>
              {n.buttonLabel}
            </Link>
          ))}
      </div>
    </article>
  );
}
