"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import type { LoyaltySummaryDTO } from "@/lib/loyalty-panel-shared";

// Pocos indicadores, pero accionables (spec de Fidelización V1, punto 7).
export default function SummaryTab({ onGoPrograms }: { onGoPrograms: () => void }) {
  const [data, setData] = useState<LoyaltySummaryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<LoyaltySummaryDTO>("/api/admin/loyalty/summary")
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }, []);

  if (error) return <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-neutral-500">Cargando...</p>;

  const rate =
    data.redemptionRate === null ? "—" : `${Math.round(data.redemptionRate * 100)}%`;

  const cards: { label: string; value: string; hint: string }[] = [
    {
      label: "Clientes en fidelización",
      value: data.customers.toLocaleString("es-AR"),
      hint: "Con avance en algún programa",
    },
    {
      label: "Beneficios emitidos",
      value: data.issued.toLocaleString("es-AR"),
      hint: "Desbloqueados por tus clientes",
    },
    {
      label: "Beneficios utilizados",
      value: data.used.toLocaleString("es-AR"),
      hint: "Canjeados en un pedido",
    },
    {
      label: "Tasa de canje",
      value: rate,
      hint: "Utilizados sobre emitidos",
    },
    {
      label: "Ventas con beneficio",
      value: formatCurrency(data.salesWithBenefit),
      hint: "Lo que facturaron esos pedidos (productos)",
    },
    {
      label: "Descuento total otorgado",
      value: formatCurrency(data.discountTotal),
      hint: "Lo que costó el programa",
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <p className="text-xs uppercase tracking-wide text-neutral-400">{c.label}</p>
            <p className="mt-1 text-2xl font-bold text-neutral-900">{c.value}</p>
            <p className="mt-0.5 text-xs text-neutral-400">{c.hint}</p>
          </div>
        ))}
      </div>
      {data.customers === 0 && data.issued === 0 && (
        <p className="rounded-2xl border border-neutral-200 bg-white p-5 text-sm text-neutral-600 shadow-sm">
          Todavía no hay actividad. El avance se suma cuando un pedido pasa a <b>Entregado</b>, solo
          para los clientes que piden con un teléfono válido y solo después de crear el programa.{" "}
          <button onClick={onGoPrograms} className="font-semibold text-brand-700 underline">
            Crear o revisar mis programas
          </button>
        </p>
      )}
    </div>
  );
}
