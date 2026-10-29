"use client";

import { useEffect, useRef, useState } from "react";

// Aparición suave al desplazarse: el contenido entra con un fundido y un leve movimiento la primera vez
// que se ve en pantalla. Sin JavaScript o con "reducir movimiento" activado en el dispositivo se muestra
// directamente, sin animación.
export default function Reveal({
  children,
  delay = 0,
  variant = "up",
  className = "",
}: {
  children: React.ReactNode;
  // Milisegundos de espera (para escalonar elementos vecinos).
  delay?: number;
  variant?: "up" | "zoom";
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const hidden = variant === "zoom" ? "opacity-0 scale-95" : "opacity-0 translate-y-6";
  return (
    <div
      ref={ref}
      style={{ transitionDelay: shown ? `${delay}ms` : "0ms" }}
      className={
        "transition-all duration-700 ease-out motion-reduce:transition-none " +
        (shown ? "opacity-100 translate-y-0 scale-100" : hidden + " motion-reduce:opacity-100 motion-reduce:translate-y-0 motion-reduce:scale-100") +
        " " +
        className
      }
    >
      {children}
    </div>
  );
}
