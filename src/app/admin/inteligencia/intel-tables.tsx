"use client";

import { useEffect, useState } from "react";
import { formatCurrency } from "@/types";
import type {
  ProfitFlag,
  ProfitabilityDTO,
  PurchaseDTO,
  SalesDTO,
} from "@/lib/intelligence-shared";
import { NotReady, PeriodNote } from "./intel-parts";

// Pestañas con tablas: compra sugerida, rentabilidad y ventas.

const nf = (n: number, digits = 1) => n.toLocaleString("es-AR", { maximumFractionDigits: digits });
const pct = (n: number) => `${nf(n * 100, 1)}%`;

// Resalta (y lleva a la vista) la fila de la que viene un mensaje del Resumen.
function useFocusRow(focus: string | null, ready: boolean) {
  useEffect(() => {
    if (!focus || !ready) return;
    document.getElementById(`row-${focus}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus, ready]);
}

const th = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500";
const td = "px-3 py-2.5 text-sm text-neutral-800";
const rowClass = (on: boolean) => "border-t border-neutral-100" + (on ? " bg-amber-50" : "");

// --- Compra sugerida --------------------------------------------------------------

export function PurchaseTab({ data, focus }: { data: PurchaseDTO; focus: string | null }) {
  useFocusRow(focus, data.rows.length > 0);
  if (!data.period) return <NotReady reason={data.reason ?? "Todavía no se puede calcular."} />;

  return (
    <div>
      <PeriodNote period={data.period}>
        Es una estimación basada en tu historial de consumo, no una certeza.
      </PeriodNote>
      <div className="mb-4 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600">
        <span className="font-semibold text-neutral-800">Cómo se calcula: </span>
        compra sugerida = consumo esperado de los próximos {data.horizonDays} días − lo que tenés + stock
        de seguridad. El consumo esperado es el promedio semanal real del período; el stock de seguridad
        es el mínimo que cargaste en cada insumo.
      </div>
      {data.rows.length === 0 ? (
        <NotReady reason="No hubo consumo de insumos en el período, así que no hay nada para estimar." />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr>
                <th className={th}>Insumo</th>
                <th className={th}>Tenés</th>
                <th className={th}>Esperado ({data.horizonDays} días)</th>
                <th className={th}>Seguridad</th>
                <th className={th}>Compra sugerida</th>
                <th className={th}>Te alcanza</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.itemId} id={`row-${r.itemId}`} className={rowClass(focus === r.itemId)}>
                  <td className={td + " font-semibold"}>{r.name}</td>
                  <td className={td}>
                    {nf(r.stock)} {r.unitText}
                  </td>
                  <td className={td}>
                    {nf(r.expected)} {r.unitText}
                  </td>
                  <td className={td}>
                    {r.noSafety ? (
                      <span className="text-neutral-400" title="Sin mínimo cargado">
                        sin mínimo
                      </span>
                    ) : (
                      `${nf(r.safety)} ${r.unitText}`
                    )}
                  </td>
                  <td className={td}>
                    {r.status === "BUY" ? (
                      <span className="font-bold text-navy-900">
                        ~{nf(r.suggested)} {r.unitText}
                      </span>
                    ) : (
                      <span className="text-green-700">No hace falta</span>
                    )}
                  </td>
                  <td className={td}>
                    {r.coverageDays === null ? "—" : `~${nf(r.coverageDays)} días`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// --- Rentabilidad -------------------------------------------------------------------

type SortKey = "units" | "revenue" | "foodCost" | "margin";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "units", label: "Unidades" },
  { key: "revenue", label: "Facturación" },
  { key: "foodCost", label: "Food cost" },
  { key: "margin", label: "Margen" },
];

const FLAG_LABELS: Record<ProfitFlag, { text: string; className: string }> = {
  POPULAR_LOW_MARGIN: { text: "Popular y poco rentable", className: "bg-red-100 text-red-700" },
  HIGH_FOOD_COST: { text: "Food cost alto", className: "bg-amber-100 text-amber-700" },
  INCOMPLETE_COST: { text: "Costo incompleto", className: "bg-neutral-100 text-neutral-600" },
};

export function ProfitabilityTab({ data, focus }: { data: ProfitabilityDTO; focus: string | null }) {
  const [sort, setSort] = useState<SortKey>("units");
  useFocusRow(focus, data.rows.length > 0);
  if (data.reason && data.rows.length === 0) return <NotReady reason={data.reason} />;

  const rows = [...data.rows].sort((a, b) => {
    // Los de costo incompleto (sin food cost ni margen) van al final.
    if (sort === "foodCost" || sort === "margin") {
      const av = sort === "foodCost" ? a.foodCost : a.margin;
      const bv = sort === "foodCost" ? b.foodCost : b.margin;
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return sort === "foodCost" ? bv - av : bv - av;
    }
    return b[sort] - a[sort];
  });

  return (
    <div>
      <PeriodNote period={data.period}>
        Las unidades y la facturación son del período; precio, costo y margen son los de hoy.
      </PeriodNote>
      <div className="mb-4 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600">
        <span className="font-semibold text-neutral-800">Cómo se calcula: </span>
        costo = suma de los insumos de la receta al costo de su última compra. Food cost = costo ÷ precio.
        Margen = precio − costo. No incluye adicionales ni descuentos.
        {data.channelWeighted &&
          " Los insumos que solo aplican a envío o a retiro se reparten según cuánto se vendió por cada canal."}
        {" "}Se marca como food cost alto a partir de {pct(data.foodCostHigh)}.
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-neutral-500">Ordenar por:</span>
        {SORTS.map((s) => (
          <button
            key={s.key}
            onClick={() => setSort(s.key)}
            className={
              "rounded-full border px-3 py-1 text-xs font-semibold transition " +
              (sort === s.key
                ? "border-brand-600 bg-brand-600 text-white"
                : "border-neutral-300 text-neutral-600 hover:bg-neutral-50")
            }
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full min-w-[760px]">
          <thead>
            <tr>
              <th className={th}>Producto</th>
              <th className={th}>Precio</th>
              <th className={th}>Costo</th>
              <th className={th}>Food cost</th>
              <th className={th}>Margen</th>
              <th className={th}>Unidades</th>
              <th className={th}>Facturación</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId} id={`row-${r.productId}`} className={rowClass(focus === r.productId)}>
                <td className={td}>
                  <p className="font-semibold">{r.name}</p>
                  {r.flags.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {r.flags.map((f) => (
                        <span
                          key={f}
                          className={"rounded-full px-2 py-0.5 text-[11px] font-semibold " + FLAG_LABELS[f].className}
                        >
                          {FLAG_LABELS[f].text}
                        </span>
                      ))}
                    </div>
                  )}
                  {r.missingCosts.length > 0 && (
                    <p className="mt-1 text-xs text-neutral-500">Falta el costo de: {r.missingCosts.join(", ")}</p>
                  )}
                </td>
                <td className={td}>{formatCurrency(r.price)}</td>
                <td className={td}>{r.cost === null ? "—" : formatCurrency(r.cost)}</td>
                <td className={td}>{r.foodCost === null ? "—" : pct(r.foodCost)}</td>
                <td className={td}>{r.margin === null ? "—" : formatCurrency(r.margin)}</td>
                <td className={td}>{r.units}</td>
                <td className={td}>{formatCurrency(r.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.withoutRecipe > 0 && (
        <p className="mt-3 text-xs text-neutral-500">
          {data.withoutRecipe === 1 ? "1 producto no tiene" : `${data.withoutRecipe} productos no tienen`} receta
          cargada, por eso no se analizan.
        </p>
      )}
    </div>
  );
}

// --- Ventas ---------------------------------------------------------------------------

const hh = (h: number) => `${h} h`;

export function SalesTab({ data, focus }: { data: SalesDTO; focus: string | null }) {
  useFocusRow(focus, data.products.length > 0);
  if (!data.period) return <NotReady reason={data.reason ?? "Todavía no se puede calcular."} />;

  const change = (cur: number, prev: number) =>
    prev <= 0
      ? null
      : cur === prev
        ? "Igual que el período anterior"
        : `${cur > prev ? "+" : "−"}${pct(Math.abs(cur - prev) / prev)} vs período anterior`;
  const revChange = change(data.revenue, data.prevRevenue);
  const ordChange = change(data.orders, data.prevOrders);

  // Lunes a domingo.
  const days = [...data.weekdays.slice(1), data.weekdays[0]];
  const maxRev = Math.max(1, ...days.map((d) => d.revenue));
  const maxHour = Math.max(1, ...data.hours.map((h) => h.orders));
  const firstHour = data.hours.findIndex((h) => h.orders > 0);
  const lastHour = data.hours.length - 1 - [...data.hours].reverse().findIndex((h) => h.orders > 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <PeriodNote period={data.period}>
          Todo son datos reales de pedidos aceptados. La facturación es el total de los pedidos (incluye envío).
        </PeriodNote>
        {data.reason && <NotReady reason={data.reason} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Facturación</p>
            <p className="mt-1 text-2xl font-bold text-navy-900">{formatCurrency(data.revenue)}</p>
            {revChange && <p className="text-xs text-neutral-500">{revChange}</p>}
          </div>
          <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Pedidos</p>
            <p className="mt-1 text-2xl font-bold text-navy-900">{data.orders}</p>
            {ordChange && <p className="text-xs text-neutral-500">{ordChange}</p>}
          </div>
        </div>
      </div>

      {data.orders > 0 && (
        <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-base font-bold text-navy-900">Facturación por día de la semana</h3>
          <ul className="flex flex-col gap-2">
            {days.map((d) => (
              <li key={d.day} className="flex items-center gap-3 text-sm">
                <span className="w-24 capitalize text-neutral-600">{d.label}</span>
                <div className="h-3 flex-1 rounded-full bg-neutral-100">
                  <div
                    className="h-3 rounded-full bg-brand-600"
                    style={{ width: `${Math.round((d.revenue / maxRev) * 100)}%` }}
                  />
                </div>
                <span className="w-28 text-right text-neutral-800">{formatCurrency(d.revenue)}</span>
                <span className="w-20 text-right text-xs text-neutral-500">{d.orders} ped.</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.busiestBlock && firstHour >= 0 && (
        <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
          <h3 className="mb-1 text-base font-bold text-navy-900">Pedidos por horario</h3>
          <p className="mb-3 text-sm text-neutral-600">
            Franja de más movimiento: de {hh(data.busiestBlock.fromHour)} a {hh(data.busiestBlock.toHour)} (
            {data.busiestBlock.orders} pedidos). Horario de Argentina.
          </p>
          <div className="flex items-end gap-1" style={{ height: 80 }}>
            {data.hours.slice(firstHour, lastHour + 1).map((h) => (
              <div key={h.hour} className="flex flex-1 flex-col items-center justify-end gap-1">
                <div
                  className="w-full rounded-t bg-brand-600"
                  style={{ height: `${Math.max(2, Math.round((h.orders / maxHour) * 64))}px` }}
                  title={`${h.hour} h: ${h.orders} pedidos`}
                />
                <span className="text-[10px] text-neutral-500">{h.hour}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.products.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full min-w-[560px]">
            <thead>
              <tr>
                <th className={th}>Producto</th>
                <th className={th}>Unidades</th>
                <th className={th}>Período anterior</th>
                <th className={th}>Variación</th>
                <th className={th}>Facturación</th>
              </tr>
            </thead>
            <tbody>
              {data.products.map((p) => {
                const key = p.productId ?? p.name;
                return (
                  <tr key={key} id={`row-${key}`} className={rowClass(focus === key)}>
                    <td className={td + " font-semibold"}>{p.name}</td>
                    <td className={td}>{p.units}</td>
                    <td className={td}>{p.prevUnits}</td>
                    <td className={td}>
                      {p.change === null ? (
                        <span className="text-neutral-400">sin base</span>
                      ) : (
                        <span className={p.change >= 0 ? "text-green-700" : "text-red-600"}>
                          {p.change >= 0 ? "+" : "−"}
                          {pct(Math.abs(p.change))}
                        </span>
                      )}
                    </td>
                    <td className={td}>{formatCurrency(p.revenue)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
