"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { useMe } from "@/lib/use-me";
import type { OrderStatus } from "@/types";

// Dashboard de la cocina: qué está pasando con los pedidos y los productos. Ningún número del
// negocio (facturación, ventas, ticket): solo unidades y estados. El servidor tampoco manda
// importes en estas respuestas.

type Summary = {
  topMonth: { name: string; units: number }[];
  topToday: { name: string; units: number }[];
  paused: { name: string; category: string | null; status: "unavailable" | "noDelivery" | "noPickup" }[];
};

type DayCounts = { orders: number; byStatus: Record<OrderStatus, number> };

const PAUSED_LABELS = {
  unavailable: "Agotado / pausado",
  noDelivery: "Sin delivery",
  noPickup: "Sin takeaway",
} as const;

export default function KitchenDashboardClient() {
  const me = useMe();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [day, setDay] = useState<DayCounts | null>(null);
  const [storeName, setStoreName] = useState<string | null>(null);

  useEffect(() => {
    function load() {
      apiFetch<Summary>("/api/admin/kitchen-summary").then(setSummary).catch(() => {});
      apiFetch<DayCounts>("/api/admin/metrics").then(setDay).catch(() => {});
    }
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    apiFetch<{ storeName?: string }>("/api/admin/settings")
      .then((s) => setStoreName(s.storeName ?? null))
      .catch(() => {});
  }, []);

  const today = new Date().toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/Argentina/Buenos_Aires",
  });

  const inKitchen = day
    ? day.byStatus.PENDING + day.byStatus.CONFIRMED + day.byStatus.IN_PROGRESS + day.byStatus.READY
    : null;

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy-900">
            {me ? `Hola, ${me.name.split(" ")[0]}` : "Cocina"}
            {storeName ? <span className="font-normal text-neutral-400"> · {storeName}</span> : null}
          </h2>
          <p className="text-sm capitalize text-neutral-500">{today}</p>
        </div>
        <Link
          href="/comanda"
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
        >
          Abrir comanda
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Pedidos hoy" value={day ? day.orders : "—"} />
        <Kpi label="En cocina ahora" value={inKitchen ?? "—"} />
        <Kpi label="Listos para entregar" value={day ? day.byStatus.READY : "—"} />
        <Kpi label="Entregados hoy" value={day ? day.byStatus.DELIVERED : "—"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <TopList
          title="Lo más vendido del mes"
          hint="Unidades vendidas en el mes en curso"
          rows={summary?.topMonth ?? null}
        />
        <TopList
          title="Lo más vendido hoy"
          hint="Unidades vendidas en la jornada de hoy"
          rows={summary?.topToday ?? null}
        />
      </div>

      <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
        <h3 className="font-semibold text-neutral-900">Productos agotados o pausados</h3>
        <p className="text-xs text-neutral-400">
          Lo que hoy no se puede pedir en alguno de los canales ·{" "}
          <Link href="/admin/menu-operativo" className="font-medium text-brand-600 hover:underline">
            Ir al menú operativo
          </Link>
        </p>
        {summary === null ? (
          <p className="mt-3 text-sm text-neutral-400">Cargando...</p>
        ) : summary.paused.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">Está todo disponible.</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100">
            {summary.paused.map((p) => (
              <li key={p.name} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate text-neutral-800">
                  {p.name}
                  {p.category && <span className="text-neutral-400"> · {p.category}</span>}
                </span>
                <span
                  className={
                    "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium " +
                    (p.status === "unavailable" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700")
                  }
                >
                  {PAUSED_LABELS[p.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function TopList({
  title,
  hint,
  rows,
}: {
  title: string;
  hint: string;
  rows: { name: string; units: number }[] | null;
}) {
  const max = rows && rows.length > 0 ? rows[0].units : 0;
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h3 className="font-semibold text-neutral-900">{title}</h3>
      <p className="text-xs text-neutral-400">{hint}</p>
      {rows === null ? (
        <p className="mt-3 text-sm text-neutral-400">Cargando...</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-500">Todavía no hay ventas en este período.</p>
      ) : (
        <ol className="mt-3 space-y-2.5">
          {rows.map((r, i) => (
            <li key={r.name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-neutral-800">
                  <span className="mr-2 text-neutral-400">{i + 1}.</span>
                  {r.name}
                </span>
                <span className="shrink-0 font-semibold text-neutral-900">
                  {r.units} {r.units === 1 ? "unidad" : "unidades"}
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-neutral-100">
                <div
                  className="h-1.5 rounded-full bg-brand-500"
                  style={{ width: `${max > 0 ? Math.max(4, Math.round((r.units / max) * 100)) : 0}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Kpi({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-xs uppercase tracking-wide text-neutral-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-neutral-900">{value}</p>
    </div>
  );
}
