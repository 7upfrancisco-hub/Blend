"use client";

import Link from "next/link";
import type { InsightDTO, PeriodDTO } from "@/lib/intelligence-shared";
import { KIND_LABELS } from "@/lib/intelligence-shared";

// Piezas compartidas de la pantalla de Blend Intelligence.

export function periodLabel(p: PeriodDTO): string {
  const f = (iso: string) =>
    new Date(iso).toLocaleDateString("es-AR", {
      day: "numeric",
      month: "short",
      timeZone: "America/Argentina/Buenos_Aires",
    });
  return `${f(p.from)} al ${f(p.to)} (${p.days} días)`;
}

export function PeriodNote({ period, children }: { period: PeriodDTO | null; children?: React.ReactNode }) {
  if (!period) return null;
  return (
    <p className="mb-3 text-xs text-neutral-500">
      Período usado: {periodLabel(period)}. {children}
    </p>
  );
}

// Aviso cuando todavía no se puede calcular algo (sin historial, sin stock...).
export function NotReady({ reason }: { reason: string }) {
  return (
    <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
      {reason}
    </p>
  );
}

const SEVERITY_STYLES = {
  high: "border-red-200 bg-red-50",
  medium: "border-amber-200 bg-amber-50",
  info: "border-sky-200 bg-sky-50",
} as const;

const SEVERITY_DOT = {
  high: "bg-red-500",
  medium: "bg-amber-500",
  info: "bg-sky-500",
} as const;

export function CertaintyBadge({ certainty }: { certainty: InsightDTO["certainty"] }) {
  return certainty === "estimate" ? (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
      Estimación
    </span>
  ) : (
    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-600">
      Dato real
    </span>
  );
}

// Un mensaje: qué pasó, por qué importa, qué revisar y los datos de los que sale.
export function InsightCard({
  insight,
  onOpen,
  compact = false,
  highlight = false,
}: {
  insight: InsightDTO;
  // Lleva a la pestaña con el dato de origen (solo en el Resumen).
  onOpen?: (insight: InsightDTO) => void;
  compact?: boolean;
  highlight?: boolean;
}) {
  const fromStock = insight.kind === "stock" || insight.kind === "costs" || insight.kind === "waste";
  return (
    <div
      id={`insight-${insight.id}`}
      className={
        "rounded-2xl border p-4 " +
        SEVERITY_STYLES[insight.severity] +
        (highlight ? " ring-2 ring-brand-600" : "")
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={"h-2.5 w-2.5 rounded-full " + SEVERITY_DOT[insight.severity]} />
        <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {KIND_LABELS[insight.kind]}
        </span>
        <CertaintyBadge certainty={insight.certainty} />
      </div>
      <p className="mt-2 text-sm font-bold text-navy-900">{insight.title}</p>
      {!compact && (
        <>
          <p className="mt-1 text-sm text-neutral-700">
            <span className="font-semibold">Por qué importa: </span>
            {insight.why}
          </p>
          <p className="mt-1 text-sm text-neutral-700">
            <span className="font-semibold">Qué revisar: </span>
            {insight.check}
          </p>
        </>
      )}
      <details className="mt-2 text-sm text-neutral-600">
        <summary className="cursor-pointer text-xs font-semibold text-neutral-500">
          Datos en los que se basa
        </summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {insight.basis.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
      </details>
      {(onOpen || fromStock) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {onOpen && (
            <button
              onClick={() => onOpen(insight)}
              className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50"
            >
              Ver el dato
            </button>
          )}
          {fromStock && (
            <Link
              href="/admin/stock"
              className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50"
            >
              Ir a Stock
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
