"use client";

import { useState } from "react";
import {
  CONDITION_LABELS,
  type CatalogOptionsDTO,
  type Condition,
  type CountOp,
} from "@/lib/marketing-segments-shared";

// Editor de UN filtro de una audiencia. Cada tipo muestra solo los campos que necesita.

const inputClass =
  "rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm focus:border-brand-500 focus:outline-none";

function NumberField({
  value,
  onChange,
  min = 1,
  max,
  width = "w-24",
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  width?: string;
  label: string;
}) {
  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      value={Number.isFinite(value) ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
      className={inputClass + " " + width}
    />
  );
}

// "en total" o "en los últimos N días".
function WindowField({ days, onChange }: { days: number | undefined; onChange: (d: number | undefined) => void }) {
  return (
    <>
      <select
        aria-label="Período"
        value={days === undefined ? "total" : "days"}
        onChange={(e) => onChange(e.target.value === "total" ? undefined : 30)}
        className={inputClass}
      >
        <option value="total">en total</option>
        <option value="days">en los últimos…</option>
      </select>
      {days !== undefined && (
        <>
          <NumberField label="Días" value={days} max={3650} onChange={onChange} />
          <span className="text-sm text-neutral-600">días</span>
        </>
      )}
    </>
  );
}

function CheckList({
  options,
  selected,
  onChange,
  placeholder,
}: {
  options: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
}) {
  const [query, setQuery] = useState("");
  const shown = options.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="mt-2 w-full">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={placeholder}
        className={inputClass + " w-full"}
      />
      <ul className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-neutral-200 p-1 text-sm">
        {shown.length === 0 && <li className="px-2 py-1 text-neutral-500">No hay resultados.</li>}
        {shown.map((o) => (
          <li key={o.id}>
            <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-neutral-50">
              <input
                type="checkbox"
                checked={selected.includes(o.id)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...selected, o.id] : selected.filter((id) => id !== o.id))
                }
              />
              {o.name}
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-neutral-500">
        {selected.length === 0 ? "Elegí al menos uno." : `${selected.length} elegido${selected.length === 1 ? "" : "s"}.`}
      </p>
    </div>
  );
}

const OP_OPTIONS: { value: CountOp; label: string }[] = [
  { value: "gte", label: "al menos" },
  { value: "lte", label: "como mucho" },
  { value: "eq", label: "exactamente" },
];

export default function ConditionEditor({
  condition,
  catalog,
  onChange,
  onRemove,
}: {
  condition: Condition;
  catalog: CatalogOptionsDTO;
  onChange: (c: Condition) => void;
  onRemove: () => void;
}) {
  const c = condition;
  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {CONDITION_LABELS[c.type]}
        </p>
        <button
          type="button"
          onClick={onRemove}
          className="rounded-md px-2 py-0.5 text-xs font-semibold text-red-700 hover:bg-red-50"
        >
          Quitar filtro
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-700">
        {c.type === "lastOrder" && (
          <>
            <select
              aria-label="Cuándo"
              value={c.when}
              onChange={(e) => onChange({ ...c, when: e.target.value as "olderThan" | "withinLast" })}
              className={inputClass}
            >
              <option value="olderThan">Su último pedido fue hace más de</option>
              <option value="withinLast">Pidió en los últimos</option>
            </select>
            <NumberField label="Días" value={c.days} max={3650} onChange={(days) => onChange({ ...c, days })} />
            <span>días</span>
          </>
        )}

        {c.type === "ordersCount" && (
          <>
            <span>Hizo</span>
            <select
              aria-label="Comparación"
              value={c.op}
              onChange={(e) => onChange({ ...c, op: e.target.value as CountOp })}
              className={inputClass}
            >
              {OP_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <NumberField label="Pedidos" value={c.value} min={0} max={100000} onChange={(value) => onChange({ ...c, value })} />
            <span>pedidos</span>
            <WindowField days={c.days} onChange={(days) => onChange({ ...c, days })} />
          </>
        )}

        {c.type === "totalSpent" && (
          <>
            <span>Gastó</span>
            <select
              aria-label="Comparación"
              value={c.op}
              onChange={(e) => onChange({ ...c, op: e.target.value as "gte" | "lte" })}
              className={inputClass}
            >
              <option value="gte">al menos</option>
              <option value="lte">como mucho</option>
            </select>
            <span>$</span>
            <NumberField label="Monto" value={c.value} min={0} width="w-32" onChange={(value) => onChange({ ...c, value })} />
            <WindowField days={c.days} onChange={(days) => onChange({ ...c, days })} />
          </>
        )}

        {c.type === "avgTicket" && (
          <>
            <span>Su ticket promedio es de</span>
            <select
              aria-label="Comparación"
              value={c.op}
              onChange={(e) => onChange({ ...c, op: e.target.value as "gte" | "lte" })}
              className={inputClass}
            >
              <option value="gte">al menos</option>
              <option value="lte">como mucho</option>
            </select>
            <span>$</span>
            <NumberField label="Monto" value={c.value} min={0} width="w-32" onChange={(value) => onChange({ ...c, value })} />
          </>
        )}

        {c.type === "spendTop" && (
          <>
            <span>Está entre el</span>
            <NumberField label="Porcentaje" value={c.percent} max={50} width="w-20" onChange={(percent) => onChange({ ...c, percent })} />
            <span>% que más gastó en tu local</span>
          </>
        )}

        {c.type === "boughtProduct" && (
          <>
            <select
              aria-label="Compró o nunca compró"
              value={c.bought ? "yes" : "no"}
              onChange={(e) => onChange({ ...c, bought: e.target.value === "yes" })}
              className={inputClass}
            >
              <option value="yes">Compró alguno de estos productos</option>
              <option value="no">Nunca compró ninguno de estos productos</option>
            </select>
            <CheckList
              options={catalog.products}
              selected={c.productIds}
              onChange={(productIds) => onChange({ ...c, productIds })}
              placeholder="Buscar producto"
            />
          </>
        )}

        {c.type === "boughtCategory" && (
          <>
            <select
              aria-label="Compró o nunca compró"
              value={c.bought ? "yes" : "no"}
              onChange={(e) => onChange({ ...c, bought: e.target.value === "yes" })}
              className={inputClass}
            >
              <option value="yes">Compró en alguna de estas categorías</option>
              <option value="no">Nunca compró en estas categorías</option>
            </select>
            <CheckList
              options={catalog.categories}
              selected={c.categoryIds}
              onChange={(categoryIds) => onChange({ ...c, categoryIds })}
              placeholder="Buscar categoría"
            />
          </>
        )}

        {c.type === "orderType" && (
          <select
            aria-label="Canal"
            value={c.orderType}
            onChange={(e) => onChange({ ...c, orderType: e.target.value as "PICKUP" | "DELIVERY" })}
            className={inputClass}
          >
            <option value="DELIVERY">Alguna vez pidió con envío</option>
            <option value="PICKUP">Alguna vez pidió para retirar</option>
          </select>
        )}

        {c.type === "usedCoupon" && (
          <select
            aria-label="Cupones"
            value={c.used ? "yes" : "no"}
            onChange={(e) => onChange({ ...c, used: e.target.value === "yes" })}
            className={inputClass}
          >
            <option value="yes">Alguna vez usó un cupón</option>
            <option value="no">Nunca usó un cupón</option>
          </select>
        )}
      </div>
    </div>
  );
}
