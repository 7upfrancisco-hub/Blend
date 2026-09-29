"use client";

import { formatCurrency } from "@/types";
import { type TierDTO, planRangeLabel } from "@/lib/billing-shared";

// Editor de la escala de planes (Fase 33), para la escala general de
// /blend-admin/facturacion y la propia de cada local. Cada plan es un abono
// mensual fijo que cubre hasta N pedidos del mes; el último plan es siempre
// "sin límite". Los números se editan como texto para poder dejar un campo
// vacío mientras se tipea; la validación de verdad la hace el server.

export interface TierDraft {
  name: string;
  maxOrders: string; // "" en el último plan (sin límite)
  price: string;
}

export function tiersToDraft(tiers: TierDTO[]): TierDraft[] {
  if (tiers.length === 0) return [{ name: "", maxOrders: "", price: "" }];
  return tiers.map((t) => ({
    name: t.name,
    maxOrders: t.maxOrders === null ? "" : String(t.maxOrders),
    price: String(t.price),
  }));
}

function toNumber(s: string): number {
  return Number(s.replace(/\./g, "").replace(",", ".")) || 0;
}

export function draftToTiers(draft: TierDraft[]): TierDTO[] {
  return draft.map((d, i) => ({
    name: d.name.trim(),
    maxOrders: i === draft.length - 1 ? null : toNumber(d.maxOrders) || null,
    price: toNumber(d.price),
  }));
}

export default function BillingTierEditor({
  value,
  onChange,
}: {
  value: TierDraft[];
  onChange: (next: TierDraft[]) => void;
}) {
  const parsed = draftToTiers(value);
  const lastIndex = value.length - 1;

  function update(i: number, patch: Partial<TierDraft>) {
    onChange(value.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  }

  // El plan nuevo entra antes del último (que es el "sin límite").
  function addPlan() {
    const prevMax = parsed.length >= 2 ? parsed[parsed.length - 2].maxOrders ?? 0 : 0;
    const row = { name: "", maxOrders: String(prevMax + 100), price: "" };
    onChange([...value.slice(0, lastIndex), row, value[lastIndex]]);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="hidden grid-cols-[1.4fr_1fr_1fr_auto] gap-2 text-xs font-medium text-neutral-500 sm:grid">
        <span>Plan</span>
        <span>Hasta (pedidos/mes)</span>
        <span>Abono mensual</span>
        <span className="w-6" />
      </div>
      {value.map((row, i) => {
        const isLast = i === lastIndex;
        return (
          <div key={i} className="grid grid-cols-[1.4fr_1fr_1fr_auto] items-center gap-2">
            <input
              value={row.name}
              onChange={(e) => update(i, { name: e.target.value })}
              placeholder="Ej. BLEND START"
              className="min-w-0 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
            />
            {isLast ? (
              <span className="rounded-lg border border-dashed border-neutral-300 px-3 py-1.5 text-sm text-neutral-400">
                Sin límite
              </span>
            ) : (
              <input
                inputMode="numeric"
                value={row.maxOrders}
                onChange={(e) => update(i, { maxOrders: e.target.value })}
                placeholder="200"
                className="min-w-0 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
              />
            )}
            <div className="flex min-w-0 items-center rounded-lg border border-neutral-300 focus-within:border-navy-500">
              <span className="pl-3 text-sm text-neutral-400">$</span>
              <input
                inputMode="decimal"
                value={row.price}
                onChange={(e) => update(i, { price: e.target.value })}
                placeholder="0"
                className="w-full min-w-0 rounded-lg px-2 py-1.5 text-sm focus:outline-none"
              />
            </div>
            {value.length > 1 && !isLast ? (
              <button
                type="button"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                aria-label="Quitar plan"
                className="w-6 text-lg leading-none text-neutral-400 hover:text-red-600"
              >
                ×
              </button>
            ) : (
              <span className="w-6" />
            )}
            <p className="col-span-4 -mt-1 text-xs text-neutral-400">
              {planRangeLabel(parsed, i)} → {formatCurrency(parsed[i].price)} por mes
            </p>
          </div>
        );
      })}
      <button
        type="button"
        onClick={addPlan}
        className="w-fit text-xs font-semibold text-navy-700 hover:underline"
      >
        + Agregar plan
      </button>
      <p className="text-xs text-neutral-400">
        A cada local se le cobra el abono del plan que le toca según sus pedidos
        aceptados del mes. El último plan cubre todo lo que supere al anterior.
      </p>
    </div>
  );
}
