"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { readableOn, type ClubToneColors } from "@/lib/club-shared";

// Ventana del Club (detalle del beneficio, ficha de un personaje): se abre sobre toda la página, lleva el foco
// adentro y lo devuelve al cerrar, se cierra con Esc o tocando afuera, y no deja mover el fondo. En el celular sube
// desde abajo; en computadora va centrada. Los colores son los del tono que se le pase (siempre uno claro).

export function withAlpha(color: string, alpha: number): string {
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export default function ClubDialog({
  title,
  headingClass,
  colors,
  onClose,
  children,
  footer,
}: {
  title: string;
  headingClass: string;
  colors: ClubToneColors;
  onClose: () => void;
  children: React.ReactNode;
  // Botones de abajo (si no se pasa, solo "Cerrar").
  footer?: React.ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!mounted) return;
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !boxRef.current) return;
      const items = boxRef.current.querySelectorAll<HTMLElement>("button, a[href]");
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  if (!mounted) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ backgroundColor: colors.bg, color: colors.fg }}
        className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-6 shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-4">
          <h3 id={titleId} className={headingClass + " text-2xl font-extrabold leading-tight"}>
            {title}
          </h3>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            style={{ border: `2px solid ${withAlpha(colors.fg, 0.3)}` }}
            className="club-focus flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg font-bold leading-none"
          >
            ×
          </button>
        </div>
        {children}
        <div className="mt-6 flex flex-wrap gap-3">
          {footer}
          <button
            type="button"
            onClick={onClose}
            style={{ border: `2px solid ${withAlpha(colors.fg, 0.3)}` }}
            className="club-focus rounded-full px-5 py-2.5 text-sm font-bold"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Botón principal de una ventana (el color de la marca).
export function dialogPrimary(colors: ClubToneColors) {
  return { backgroundColor: colors.highlight, color: readableOn(colors.highlight), "--club-ring": colors.fg } as React.CSSProperties;
}
