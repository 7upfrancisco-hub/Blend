"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import type { RecipeDTO, StockItemDTO } from "@/lib/stock";
import { Actions, Modal } from "./stock-modals";
import { ALL_UNITS, UNIT_FACTOR, UNIT_FAMILY, UNIT_NAME, parseNum, type Unit } from "./stock-shared";

type Scope = "ALWAYS" | "DELIVERY" | "PICKUP";

interface Row {
  key: number;
  itemId: string;
  qty: string;
  unit: Unit;
  appliesTo: Scope;
}

const SCOPE_LABEL: Record<Scope, string> = {
  ALWAYS: "Siempre",
  DELIVERY: "Solo envío",
  PICKUP: "Solo retiro",
};

const unitShort = (u: Unit) => UNIT_NAME[u].match(/\((.*)\)/)?.[1] ?? "";

// Receta de un producto: qué insumos consume UNA unidad vendida. Se descuentan del
// stock cuando el pedido se entrega.
export function RecipeModal({
  productId,
  productName,
  items,
  onClose,
  onSaved,
}: {
  productId: string;
  productName: string;
  items: StockItemDTO[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [recipe, setRecipe] = useState<RecipeDTO | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  // Reparto por grupo de adicionales: cantidad (texto) y unidad.
  const [splits, setSplits] = useState<Record<string, { qty: string; unit: Unit }>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seq, setSeq] = useState(1);

  useEffect(() => {
    let cancelled = false;
    apiFetch<RecipeDTO>(`/api/admin/stock/recipes/${productId}`)
      .then((r) => {
        if (cancelled) return;
        setRecipe(r);
        setRows(
          r.lines.map((l, i) => ({
            key: i + 1,
            itemId: l.itemId,
            qty: String(l.quantity),
            unit: l.unit as Unit,
            appliesTo: l.appliesTo,
          }))
        );
        setSeq(r.lines.length + 1);
        setSplits(
          Object.fromEntries(
            r.groups.map((g) => [
              g.groupId,
              {
                qty: g.splitQuantity !== null ? String(g.splitQuantity) : "",
                unit: ((g.splitUnit as Unit | null) ?? "KG") as Unit,
              },
            ])
          )
        );
      })
      .catch((err: ApiError) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const byId = new Map(items.map((i) => [i.id, i]));
  // Solo se ofrecen insumos activos (más los que ya estaban en la receta).
  const usable = items.filter((i) => i.active || rows.some((r) => r.itemId === i.id));

  function update(key: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  // Costo estimado en vivo, con el último costo de cada insumo.
  let cost = 0;
  let missing = 0;
  for (const r of rows) {
    const item = byId.get(r.itemId);
    const q = parseNum(r.qty);
    if (!item || q === null || q <= 0) continue;
    if (item.lastCost == null) {
      missing++;
      continue;
    }
    cost += q * (UNIT_FACTOR[r.unit] / UNIT_FACTOR[item.unit as Unit]) * item.lastCost;
  }
  const price = recipe?.price ?? 0;
  const margin =
    price > 0 && missing === 0 && rows.length > 0 ? Math.round((1 - cost / price) * 100) : null;

  async function save() {
    const lines = [];
    for (const r of rows) {
      if (!r.itemId) return setError("Elegí el insumo en cada línea (o quitá las que sobran).");
      const q = parseNum(r.qty);
      if (q === null || q <= 0) return setError("Cada insumo necesita una cantidad mayor a cero.");
      lines.push({ itemId: r.itemId, quantity: q, unit: r.unit, appliesTo: r.appliesTo });
    }
    const splitBody = [];
    for (const g of recipe?.groups ?? []) {
      const sp = splits[g.groupId];
      const q = sp ? parseNum(sp.qty) : null;
      if (sp && sp.qty.trim() && (q === null || q <= 0)) {
        return setError(`El reparto de "${g.groupName}" no es válido.`);
      }
      splitBody.push({ groupId: g.groupId, quantity: q, unit: sp?.unit ?? "KG" });
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/stock/recipes/${productId}`, {
        method: "PUT",
        body: JSON.stringify({ lines, splits: splitBody }),
      });
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Receta · ${productName}`} onClose={onClose}>
      {!recipe ? (
        <p className="text-sm text-neutral-500">{error ?? "Cargando..."}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          className="space-y-4"
        >
          <p className="text-sm text-neutral-500">
            Lo que consume <strong className="text-neutral-800">una unidad</strong> de este
            producto. Cada vez que se entrega un pedido, se descuenta del stock.
          </p>

          {items.length === 0 ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Todavía no cargaste insumos. Creá los insumos primero en la pestaña
              &quot;Insumos&quot;.
            </p>
          ) : (
            <div className="space-y-3">
              {rows.length === 0 && (
                <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-500">
                  Sin insumos: este producto no descuenta stock.
                </p>
              )}
              {rows.map((r) => {
                const item = byId.get(r.itemId);
                const family = item
                  ? ALL_UNITS.filter((u) => UNIT_FAMILY[u] === UNIT_FAMILY[item.unit as Unit])
                  : [];
                return (
                  <div key={r.key} className="rounded-lg border border-neutral-200 p-3">
                    <div className="flex items-center gap-2">
                      <select
                        value={r.itemId}
                        onChange={(e) => {
                          const it = byId.get(e.target.value);
                          update(r.key, {
                            itemId: e.target.value,
                            unit: it ? (it.unit as Unit) : r.unit,
                          });
                        }}
                        aria-label="Insumo"
                        className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      >
                        <option value="">Elegir insumo...</option>
                        {usable.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name}
                            {i.active ? "" : " (inactivo)"}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        aria-label="Quitar insumo"
                        className="rounded-md px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-red-600"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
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
                      <select
                        value={r.appliesTo}
                        onChange={(e) => update(r.key, { appliesTo: e.target.value as Scope })}
                        aria-label="Aplica a"
                        className="ml-auto rounded-lg border border-neutral-300 px-2 py-2 text-sm"
                      >
                        {(Object.keys(SCOPE_LABEL) as Scope[]).map((k) => (
                          <option key={k} value={k}>
                            {SCOPE_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setRows((prev) => [
                    ...prev,
                    { key: seq, itemId: "", qty: "", unit: "UNIT", appliesTo: "ALWAYS" },
                  ]);
                  setSeq(seq + 1);
                }}
                className="rounded-md border border-dashed border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-50"
              >
                + Agregar insumo
              </button>
            </div>
          )}

          {rows.length > 0 && (
            <div className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
              <p>
                Costo estimado:{" "}
                <strong className="text-neutral-900">{formatCurrency(Math.round(cost))}</strong>
                {missing > 0 && (
                  <span className="text-amber-700">
                    {" "}
                    (sin contar {missing} insumo{missing > 1 ? "s" : ""} sin costo)
                  </span>
                )}
              </p>
              <p>
                Precio de venta: {formatCurrency(price)}
                {margin !== null && (
                  <span>
                    {" "}
                    · margen <strong className="text-neutral-900">{margin}%</strong>
                  </span>
                )}
              </p>
            </div>
          )}

          {recipe.groups.length > 0 && (
            <div className="space-y-2 border-t border-neutral-100 pt-4">
              <p className="text-sm font-medium text-neutral-700">Reparto entre las opciones elegidas</p>
              <p className="text-xs text-neutral-500">
                Para productos como el helado: cantidad total que se reparte, en partes iguales,
                entre las opciones que elija el cliente (por ejemplo, 1 kg entre sus gustos).
                Cada opción tiene que estar vinculada a su insumo en la pestaña
                &quot;Adicionales&quot;. Vacío = no reparte.
              </p>
              {recipe.groups.map((g) => {
                const sp = splits[g.groupId] ?? { qty: "", unit: "KG" as Unit };
                return (
                  <div key={g.groupId} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-[90px] text-sm text-neutral-700">{g.groupName}</span>
                    <input
                      value={sp.qty}
                      onChange={(e) =>
                        setSplits((prev) => ({ ...prev, [g.groupId]: { ...sp, qty: e.target.value } }))
                      }
                      inputMode="decimal"
                      placeholder="Cantidad"
                      aria-label={`Reparto de ${g.groupName}`}
                      className="w-24 rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
                    />
                    <select
                      value={sp.unit}
                      onChange={(e) =>
                        setSplits((prev) => ({ ...prev, [g.groupId]: { ...sp, unit: e.target.value as Unit } }))
                      }
                      aria-label="Unidad del reparto"
                      className="rounded-lg border border-neutral-300 px-2 py-2 text-sm"
                    >
                      {ALL_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {unitShort(u) || "u."}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
          <Actions saving={saving} label="Guardar receta" onClose={onClose} disabled={items.length === 0 && recipe.groups.length === 0} />
        </form>
      )}
    </Modal>
  );
}
