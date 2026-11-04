"use client";

import { useEffect, useRef, useState } from "react";

// Los personajes de la marca en la portada del Club: un grupo que respira y, cada tanto, pega un saltito (cada uno a
// su ritmo, para que no se muevan al unísono). Son los mismos PNG que ya cargó el local: no se dibuja nada nuevo.
//
// Cuidados:
//  - Solo se mueven si el dispositivo no pidió reducir el movimiento (lo resuelve el CSS en globals.css); si no, quedan
//    quietos y siguen siendo decorativos.
//  - Se frenan solos cuando salen de la pantalla (ahorra batería).
//  - Son decorativos: sin texto alternativo y fuera del árbol de accesibilidad.

const MAX = 4;

// Un ritmo distinto por personaje: demora inicial, cada cuánto salta y cuánto tarda en respirar.
const BEATS = [
  { delay: "0s", hop: "7s", breathe: "3.6s" },
  { delay: "-2.3s", hop: "8.5s", breathe: "4.2s" },
  { delay: "-4.1s", hop: "6.5s", breathe: "3.9s" },
  { delay: "-5.6s", hop: "9s", breathe: "4.6s" },
];

export default function ClubCharacterStage({ srcs }: { srcs: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const list = srcs.slice(0, MAX);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setLive(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setLive(entries.some((e) => e.isIntersecting)), { threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  if (list.length === 0) return null;
  // Pocos personajes se ven más grandes; varios comparten el ancho sin salirse de la pantalla.
  const size = list.length === 1 ? "h-40 sm:h-52 md:h-64" : list.length === 2 ? "h-36 sm:h-48 md:h-60" : "h-28 sm:h-40 md:h-52";

  return (
    <div
      ref={ref}
      aria-hidden
      data-live={live}
      className="club-stage mt-10 flex select-none items-end justify-center gap-1 sm:justify-end sm:gap-3 md:mt-0"
    >
      {list.map((src, i) => {
        const b = BEATS[i % BEATS.length];
        return (
          <span
            key={src + i}
            className="relative flex min-w-0 flex-col items-center"
            style={{ "--cs-delay": b.delay, "--cs-hop": b.hop, "--cs-breathe": b.breathe } as React.CSSProperties}
          >
            <span className="club-stage-hop">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                className={"club-stage-breathe pointer-events-none block w-auto object-contain drop-shadow-xl " + size}
                style={{ maxWidth: `${Math.floor(88 / list.length)}vw` }}
              />
            </span>
            <span className="club-stage-shadow mt-1 h-1.5 w-3/4 rounded-full bg-black/25 blur-[2px]" />
          </span>
        );
      })}
    </div>
  );
}
