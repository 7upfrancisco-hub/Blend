"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Carrusel de banners/flyers de /menu. Es un scroll horizontal con
// scroll-snap: en el celular se desliza con el dedo de forma nativa (sin
// librerías), se ve un pedazo del banner siguiente para que se note que hay
// más, y abajo van los puntitos (tocables). Avanza solo cada tanto, y deja de
// hacerlo un rato después de que el cliente lo toca.
const AUTOPLAY_MS = 5000;
const PAUSE_AFTER_TOUCH_MS = 10000;

export default function BannerCarousel({ banners }: { banners: string[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const pausedUntil = useRef(0);
  const count = banners.length;

  const slideLeft = useCallback((index: number): number => {
    const track = trackRef.current;
    const slide = track?.children[index] as HTMLElement | undefined;
    if (!track || !slide) return 0;
    return slide.offsetLeft - (track.clientWidth - slide.clientWidth) / 2;
  }, []);

  const goTo = useCallback(
    (index: number) => {
      trackRef.current?.scrollTo({ left: slideLeft(index), behavior: "smooth" });
    },
    [slideLeft]
  );

  // El punto activo sigue al banner más cercano al centro mientras se scrollea.
  function handleScroll() {
    const track = trackRef.current;
    if (!track) return;
    const center = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < track.children.length; i++) {
      const el = track.children[i] as HTMLElement;
      const dist = Math.abs(el.offsetLeft + el.clientWidth / 2 - center);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    activeRef.current = best;
    setActive(best);
  }

  function pauseAutoplay() {
    pausedUntil.current = Date.now() + PAUSE_AFTER_TOUCH_MS;
  }

  useEffect(() => {
    if (count < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      if (Date.now() < pausedUntil.current || document.hidden) return;
      goTo((activeRef.current + 1) % count); // el scroll actualiza el índice solo
    }, AUTOPLAY_MS);
    return () => window.clearInterval(id);
  }, [count, goTo]);

  if (count === 0) return null;

  return (
    <section aria-label="Novedades" className="py-4">
      <div
        ref={trackRef}
        onScroll={handleScroll}
        onTouchStart={pauseAutoplay}
        onPointerDown={pauseAutoplay}
        onWheel={pauseAutoplay}
        className={
          "flex snap-x snap-mandatory gap-3 overflow-x-auto px-6 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        }
      >
        {banners.map((url, i) => (
          <div
            key={`${i}-${url}`}
            className={
              "shrink-0 snap-center overflow-hidden rounded-2xl border border-line shadow-sm " +
              (count === 1 ? "w-full" : "w-[88%] sm:w-[28rem]")
            }
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt=""
              draggable={false}
              loading={i === 0 ? "eager" : "lazy"}
              className="aspect-video w-full select-none object-cover"
            />
          </div>
        ))}
      </div>

      {count > 1 && (
        <div className="mt-3 flex justify-center gap-2">
          {banners.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Ver banner ${i + 1}`}
              onClick={() => {
                pauseAutoplay();
                goTo(i);
              }}
              className={
                "h-2 rounded-full transition-all " +
                (i === active ? "w-5 bg-accent-solid" : "w-2 bg-muted/40")
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}
