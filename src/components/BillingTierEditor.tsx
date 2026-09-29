"use client";

import { formatCurrency } from "@/types";
import { type TierDTO, tierRangeLabel } from "@/lib/billing-shared";

// Editor de una escala de precios por pedido (Fase 33), para la escala
// general de /blend-admin/facturacion y la propia de cada local. Los valores
// se editan como texto para poder dejar un campo vacío mientras se tipea; la
// validación de verdad (primer tramo en 0, "desde" creciente) la hace el
// server.

export interface TierDraft {
  minOrders: string;
  pricePerOrder: string;
}

export function tiersToDraft(tiers: TierDTO[]): TierDraft[] {
  if (tiers.length === 0) return [{ minOrders: "0", pricePerOrder: "" }];
  return tiers.map((t) => ({
    minOrders: String(t.minOrders),
    pricePerOrder: String(t.pricePerOrder),
  }));
}

export function draftToTiers(draft: TierDraft[]): TierDTO[] {
  return draft.map((d) => ({
    minOrders: Number(d.minOrders) || 0,
    pricePerOrder: Number(d.pricePerOrder.replace(",", ".")) || 0,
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

  function update(i: number, patch: Partial<TierDraft>) {
    onChange(value.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  }

  function addRow() {
    const last = parsed[parsed.length - 1];
    onChange([
      ...value,
      { minOrders: String((last?.minOrders ?? 0) + 100), pricePerOrder: "" },
    ]);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_1fr_auto] gap-2 text-xs font-medium text-neutral-500">
        <span>Desde (pedidos del mes)</span>
        <span>Precio por pedido</span>
        <span className="w-6" />
      </div>
      {value.map((row, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          <input
            type="number"
            min={0}
            value={row.minOrders}
            disabled={i === 0}
            onChange={(e) => update(i, { minOrders: e.target.value })}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none disabled:bg-neutral-50 disabled:text-neutral-400"
          />
          <div className="flex items-center rounded-lg border border-neutral-300 focus-within:border-navy-500">
            <span className="pl-3 text-sm text-neutral-400">$</span>
            <input
              inputMode="decimal"
              value={row.pricePerOrder}
              onChange={(e) => update(i, { pricePerOrder: e.target.value })}
              placeholder="0"
              className="w-full rounded-lg px-2 py-1.5 text-sm focus:outline-none"
            />
          </div>
          {i === 0 ? (
            <span className="w-6" />
          ) : (
            <button
              type="button"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
              aria-label="Quitar tramo"
              className="w-6 text-lg leading-none text-neutral-400 hover:text-red-600"
            >
              ×
            </button>
          )}
          <p className="col-span-3 -mt-1 text-xs text-neutral-400">
            {tierRangeLabel(parsed, i)} → {formatCurrency(parsed[i].pricePerOrder)} c/u
          </p>
        </div>
      ))}
      <button
        type="button"
        onClick={addRow}
        className="w-fit text-xs font-semibold text-navy-700 hover:underline"
      >
        + Agregar tramo
      </button>
      <p className="text-xs text-neutral-400">
        Todos los pedidos del mes se cobran al precio del tramo alcanzado.
      </p>
    </div>
  );
}
