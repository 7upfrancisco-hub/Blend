"use client";

import { useRef } from "react";
import Link from "next/link";
import { readableOn, type ClubFavoriteDTO, type ClubToneColors } from "@/lib/club-shared";
import { withAlpha } from "@/components/ClubDialog";
import { formatCurrency } from "@/types";

// Favoritos del Club: un carrusel táctil de productos reales de la carta, con su precio y disponibilidad de hoy. Cada
// tarjeta abre ese producto en el menú para pedirlo. El carrusel se puede recorrer con el dedo, con el teclado (las
// tarjetas son enlaces) y con los botones de las flechas.

export default function ClubFavorites({
  favorites,
  tenantSlug,
  colors,
  headingClass,
  preview,
  onPick,
}: {
  favorites: ClubFavoriteDTO[];
  tenantSlug: string;
  colors: ClubToneColors;
  headingClass: string;
  // En la vista previa del panel todavía no hay nada elegido o los datos no son los del público.
  preview: boolean;
  // Se tocó un favorito (para medir qué se pide más).
  onPick: (productId: string) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);

  if (favorites.length === 0) {
    // Solo la vista previa muestra el hueco: el público no ve una sección vacía (la propia landing la oculta).
    return preview ? (
      <p style={{ color: colors.muted, border: `1.5px dashed ${withAlpha(colors.fg, 0.35)}` }} className="rounded-3xl p-6 text-sm">
        Todavía no elegiste favoritos, o los que elegiste hoy no se ven en la carta. Elegilos en el panel, en la tarjeta “Favoritos”.
      </p>
    ) : null;
  }

  function scrollRail(dir: -1 | 1) {
    const rail = railRef.current;
    if (!rail) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    rail.scrollBy({ left: dir * Math.max(240, rail.clientWidth * 0.8), behavior: reduce ? "auto" : "smooth" });
  }

  const arrow = "club-focus hidden h-10 w-10 items-center justify-center rounded-full text-lg font-bold transition active:scale-95 md:flex";
  const arrowStyle = { border: `2px solid ${withAlpha(colors.fg, 0.35)}` };

  return (
    <div className="relative">
      <div className="mb-3 hidden justify-end gap-2 md:flex">
        <button type="button" onClick={() => scrollRail(-1)} aria-label="Ver los anteriores" style={arrowStyle} className={arrow}>
          ←
        </button>
        <button type="button" onClick={() => scrollRail(1)} aria-label="Ver los siguientes" style={arrowStyle} className={arrow}>
          →
        </button>
      </div>
      <div
        ref={railRef}
        role="region"
        aria-label="Productos favoritos"
        tabIndex={0}
        className="club-focus -mx-6 flex scroll-pl-6 snap-x snap-mandatory gap-4 overflow-x-auto px-6 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {favorites.map((f) => {
          const shownPrice = f.discountPrice ?? f.price;
          return (
            <Link
              key={f.id}
              href={`/${tenantSlug}/menu?producto=${f.id}`}
              onClick={() => onPick(f.id)}
              aria-label={`${f.name}, ${f.fromPrice ? "desde " : ""}${formatCurrency(shownPrice)}. Pedir`}
              style={{ border: `1.5px solid ${withAlpha(colors.fg, 0.22)}`, backgroundColor: withAlpha(colors.fg, 0.05) }}
              className="club-card club-focus group flex w-[70%] shrink-0 snap-start flex-col overflow-hidden rounded-3xl transition hover:-translate-y-0.5 active:scale-[0.98] motion-reduce:transform-none sm:w-60"
            >
              <span style={{ backgroundColor: withAlpha(colors.fg, 0.08) }} className="block aspect-[4/3] w-full overflow-hidden">
                {f.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.imageUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-105 motion-reduce:transform-none" />
                )}
              </span>
              <span className="flex flex-1 flex-col gap-1 p-4">
                <span className={headingClass + " text-lg font-extrabold leading-tight"}>{f.name}</span>
                {f.description && (
                  <span style={{ color: colors.muted }} className="line-clamp-2 text-sm leading-snug">
                    {f.description}
                  </span>
                )}
                <span className="mt-auto flex items-baseline gap-2 pt-2">
                  <span className="text-base font-extrabold">
                    {f.fromPrice ? "Desde " : ""}
                    {formatCurrency(shownPrice)}
                  </span>
                  {f.discountPrice !== null && (
                    <span style={{ color: colors.muted }} className="text-sm line-through">
                      {formatCurrency(f.price)}
                    </span>
                  )}
                </span>
                <span style={{ backgroundColor: colors.highlight, color: readableOn(colors.highlight) }} className="mt-2 inline-flex w-fit items-center rounded-full px-4 py-1.5 text-sm font-bold">
                  Pedir
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
