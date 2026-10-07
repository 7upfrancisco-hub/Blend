"use client";

import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { OptionEffectDTO, OptionGroupStockDTO, OptionStockDTO, StockItemDTO } from "@/lib/stock";
import { Actions, Modal } from "./stock-modals";
import { ALL_UNITS, UNIT_FAMILY, UNIT_NAME, parseNum, type Unit } from "./stock-shared";

interface Row {
  key: number;
  itemId: string;
  effect: OptionEffectDTO;
  qty: string;
  unit: Unit;
}

const EFFECT_LABEL: Record<OptionEffectDTO, string> = {
  ADD: "Suma consumo",
  REMOVE: "Quita de la receta",
  SPLIT: "Gusto: recibe su parte del reparto",
};

const EFFECT_HELP: Record<OptionEffectDTO, string> = {
  ADD: "Al elegir esta opción se descuenta esta cantidad de más (por ejemplo, un extra de cheddar).",
  REMOVE:
    "Al elegir esta opción, el producto deja de descontar este insumo (por ejemplo, \"sin cebolla\").",
  SPLIT:
    "Este insumo es el de este gusto: recibe su parte de la cantidad que el producto reparte entre las opciones elegidas (se configura en la receta del producto).",
};

const unitShort = (u: Unit) => UNIT_NAME[u].match(/\((.*)\)/)?.[1] ?? "";

// Qué hace una opción de un grupo de adicionales sobre el stock.
export function OptionModal({
  group,
  option,
  items,
  onClose,
  onSaved,
}: {
  group: OptionGroupStockDTO;
  option: OptionStockDTO;
  items: StockItemDTO[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const [rows, setRows] = useState<Row[]>(
    option.lines.map((l, i) => ({
      key: i + 1,
      itemId: l.itemId,
      effect: l.effect,
      qty: l.effect === "ADD" ? String(l.quantity) : "",
      unit: l.unit as Unit,
    }))
  );
  const [seq, setSeq] = useState(option.lines.length + 1);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const usable = items.filter((i) => i.active || rows.some((r) => r.itemId === i.id));
  const defaultEffect: OptionEffectDTO = group.type === "REMOVE" ? "REMOVE" : "ADD";

  function update(key: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function save() {
    const lines = [];
    for (const r of rows) {
      if (!r.itemId) return setError("Elegí el insumo en cada línea (o quitá las que sobran).");
      if (r.effect === "ADD") {
        const q = parseNum(r.qty);
        if (q === null || q <= 0) return setError("Indicá cuánto consume cada insumo que suma.");
        lines.push({ itemId: r.itemId, effect: r.effect, quantity: q, unit: r.unit });
      } else {
        lines.push({ itemId: r.itemId, effect: r.effect });
      }
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/stock/options/${option.optionId}`, {
        method: "PUT",
        body: JSON.stringify({ lines }),
      });
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`${group.groupName} · ${option.title}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="space-y-4"
      >
        <p className="text-sm text-neutral-500">
          Qué le pasa al stock cuando un cliente elige <strong className="text-neutral-800">{option.title}</strong>.
          Si no cargás nada, esta opción no afecta el stock.
        </p>

        {items.length === 0 ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Todavía no cargaste insumos. Creá los insumos primero en la pestaña &quot;Insumos&quot;.
          </p>
        ) : (
          <div className="space-y-3">
            {rows.map((r) => {
              const item = byId.get(r.itemId);
              const family = item
                ? ALL_UNITS.filter((u) => UNIT_FAMILY[u] === UNIT_FAMILY[item.unit as Unit])
                : [];
              return (
                <div key={r.key} className="rounded-lg border border-neutral-200 p-3">
                  <div className="flex items-center gap-2">
                    <select
                      value={r.effect}
                      onChange={(e) => update(r.key, { effect: e.target.value as OptionEffectDTO })}
                      aria-label="Efecto"
                      className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                    >
                      {(Object.keys(EFFECT_LABEL) as OptionEffectDTO[]).map((k) => (
                        <option key={k} value={k}>
                          {EFFECT_LABEL[k]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                      aria-label="Quitar"
                      className="rounded-md px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-red-600"
                    >
                      ✕
                    </button>
                  </div>
                  <select
                    value={r.itemId}
                    onChange={(e) => {
                      const it = byId.get(e.target.value);
                      update(r.key, { itemId: e.target.value, unit: it ? (it.unit as Unit) : r.unit });
                    }}
                    aria-label="Insumo"
                    className="mt-2 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                  >
                    <option value="">Elegir insumo...</option>
                    {usable.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                        {i.active ? "" : " (inactivo)"}
                      </option>
                    ))}
                  </select>
                  {r.effect === "ADD" && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        value={r.qty}
                        onChange={(e) => update(r.key, { qty: e.target.value })}
                        inputMode="decimal"
                        placeholder="Cantidad"
                        aria-label="Cantidad"
                        className="w-24 rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
                      />
                      {item && family.length > 1 ? (
                        <select
                          value={r.unit}
                          onChange={(e) => update(r.key, { unit: e.target.value as Unit })}
                          aria-label="Unidad"
                          className="rounded-lg border border-neutral-300 px-2 py-2 text-sm"
                        >
                          {family.map((u) => (
                            <option key={u} value={u}>
                              {unitShort(u)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-sm text-neutral-500">{item?.unitText ?? ""}</span>
                      )}
                    </div>
                  )}
                  <p className="mt-2 text-xs text-neutral-400">{EFFECT_HELP[r.effect]}</p>
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setRows((prev) => [
                  ...prev,
                  { key: seq, itemId: "", effect: defaultEffect, qty: "", unit: "UNIT" },
                ]);
                setSeq(seq + 1);
              }}
              className="rounded-md border border-dashed border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-50"
            >
              + Agregar insumo
            </button>
          </div>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <Actions saving={saving} label="Guardar" onClose={onClose} disabled={items.length === 0} />
      </form>
    </Modal>
  );
}
