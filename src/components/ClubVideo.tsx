"use client";

import { useEffect, useRef, useState } from "react";

// Video de fondo del Club (banner y cierre de marca). Va encima de la imagen del local, que queda de portada y de
// respaldo: si el video no se puede o no se debe reproducir, se ve la imagen y nada más.
//
// Cuidados con el celular del cliente:
//  - No se reproduce si el dispositivo pidió reducir el movimiento o el uso de datos, ni con ahorro de datos o
//    conexión 2G: ahí no se descarga el video.
//  - Va siempre sin sonido y en bucle, y se pausa solo cuando sale de la pantalla (ahorra batería y datos).
//  - Con `armOnView` no empieza a descargarse hasta estar cerca de la pantalla (para el cierre, que está abajo).
//  - Tiene un botón de pausa, porque un movimiento que no se puede frenar cansa y molesta a algunas personas.
//  - Si el navegador bloquea la reproducción automática (modo de bajo consumo), queda la imagen.

function canPlay(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  if (window.matchMedia?.("(prefers-reduced-data: reduce)").matches) return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData) return false;
  if (typeof conn?.effectiveType === "string" && /(^|-)2g$/.test(conn.effectiveType)) return false;
  return true;
}

export default function ClubVideo({ src, armOnView = false }: { src: string; armOnView?: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // null = todavía no se sabe (antes de montar): no se muestra nada.
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [armed, setArmed] = useState(!armOnView);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const userPausedRef = useRef(false);

  useEffect(() => setAllowed(canPlay()), []);

  // Con `armOnView`, empieza a cargar recién cuando está por entrar en pantalla.
  useEffect(() => {
    if (armed || !allowed || typeof IntersectionObserver === "undefined") return;
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setArmed(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [armed, allowed]);

  const active = allowed === true && armed && !failed;

  // Reproduce al montarse y se pausa fuera de pantalla.
  useEffect(() => {
    const video = videoRef.current;
    const el = wrapRef.current;
    if (!active || !video || !el) return;
    video.muted = true;
    const start = () => {
      if (userPausedRef.current) return;
      video.play().catch(() => setFailed(true));
    };
    if (typeof IntersectionObserver === "undefined") {
      start();
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) start();
        else video.pause();
      },
      { threshold: 0.2 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [active]);

  function toggle() {
    const video = videoRef.current;
    if (!video) return;
    const next = !userPausedRef.current;
    userPausedRef.current = next;
    setUserPaused(next);
    if (next) video.pause();
    else video.play().catch(() => setFailed(true));
  }

  return (
    <div ref={wrapRef} className="pointer-events-none absolute inset-0">
      {active && (
        <>
          <video
            ref={videoRef}
            src={src}
            muted
            loop
            playsInline
            preload="metadata"
            aria-hidden
            tabIndex={-1}
            onPlaying={() => setReady(true)}
            onError={() => setFailed(true)}
            className={"h-full w-full object-cover transition-opacity duration-700 " + (ready ? "opacity-100" : "opacity-0")}
          />
          {ready && (
            <button
              type="button"
              onClick={toggle}
              aria-label={userPaused ? "Reproducir video de fondo" : "Pausar video de fondo"}
              className="pointer-events-auto absolute bottom-3 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/75 active:scale-95"
            >
              {userPaused ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
                  <path d="M7 5h4v14H7zM13 5h4v14h-4z" />
                </svg>
              )}
            </button>
          )}
        </>
      )}
    </div>
  );
}
