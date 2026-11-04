"use client";

import { useEffect, useRef, useState } from "react";

// Cinta de marca: una banda de punta a punta con una frase que se repite y corre despacio (como las bandas de las
// webs de marca). Es decorativa: para quien usa lector de pantalla la frase se lee una sola vez.
//
// Cuidados: quieta si el dispositivo pidió reducir el movimiento (lo resuelve el CSS en globals.css) y frenada
// cuando sale de la pantalla (ahorra batería).

export default function ClubRibbon({ text, bg, fg, headingClass, trim = false }: { text: string; bg: string; fg: string; headingClass: string; trim?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setLive(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setLive(entries.some((e) => e.isIntersecting)), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Dos grupos iguales: al correr uno su propio ancho, el segundo ocupa su lugar y el bucle no se nota.
  const group = (key: string) => (
    <span key={key} className="flex shrink-0 items-center" aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className="flex items-center">
          <span>{text}</span>
          <span className="mx-5 text-[0.7em] opacity-70 sm:mx-7">✦</span>
        </span>
      ))}
    </span>
  );

  // Borde de damero (estilo retro): dos filas de cuadritos arriba y abajo de la cinta.
  const checker = trim ? <div aria-hidden className="club-checker" style={{ "--ck-a": bg, "--ck-b": fg } as React.CSSProperties} /> : null;

  return (
    <div ref={ref} data-live={live} style={{ backgroundColor: bg, color: fg }} className="club-ribbon relative overflow-hidden">
      {checker}
      <div className="py-2.5 sm:py-3.5">
      <p className="sr-only">{text}</p>
      <div className={headingClass + " club-ribbon-track flex w-max select-none whitespace-nowrap text-xl font-extrabold uppercase italic tracking-wide sm:text-3xl"}>
        {group("a")}
        {group("b")}
      </div>
      </div>
      {checker}
    </div>
  );
}
