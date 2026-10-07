"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import type { RecipeSummaryDTO, StockItemDTO, StockMovementDTO } from "@/lib/stock";
import { ItemModal, MoveModal, type MoveType } from "./stock-modals";
import { REASON_LABEL, fmtQty } from "./stock-shared";
import { RecipeModal } from "./recipe-modal";

const AR_TZ = "America/Argentina/Buenos_Aires";

interface Summary {
  enabled: boolean;
  startedAt: string | null;
  items: number;
  low: number;
  out: number;
}

const TYPE_LABEL: Record<string, string> = {
  ENTRY: "Entrada",
  SALE: "Venta",
  WASTE: "Merma",
  INTERNAL: "Consumo interno",
  ADJUSTMENT: "Ajuste",
  REVERSAL: "Reversión",
};

const TYPE_STYLE: Record<string, string> = {
  ENTRY: "bg-green-100 text-green-800",
  SALE: "bg-neutral-100 text-neutral-700",
  WASTE: "bg-red-100 text-red-800",
  INTERNAL: "bg-amber-100 text-amber-800",
  ADJUSTMENT: "bg-blue-100 text-blue-800",
  REVERSAL: "bg-purple-100 text-purple-800",
};

function StatusBadge({ status }: { status: StockItemDTO["status"] }) {
  const map = {
    OK: ["OK", "bg-green-100 text-green-800"],
    LOW: ["Stock bajo", "bg-amber-100 text-amber-800"],
    OUT: ["Sin stock", "bg-red-100 text-red-800"],
  } as const;
  const [label, cls] = map[status];
  return (
    <span className={"rounded-full px-2 py-0.5 text-xs font-semibold " + cls}>{label}</span>
  );
}

function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", {
    timeZone: AR_TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type ModalState =
  | { kind: "item"; item: StockItemDTO | null }
  | { kind: "move"; type: MoveType; item: StockItemDTO }
  | null;

export default function StockClient() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tab, setTab] = useState<"items" | "moves" | "recipes">("items");
  const [items, setItems] = useState<StockItemDTO[] | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Recetas
  const [recipes, setRecipes] = useState<RecipeSummaryDTO[] | null>(null);
  const [onlyNoRecipe, setOnlyNoRecipe] = useState(false);
  const [recipeFor, setRecipeFor] = useState<{ productId: string; name: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Historial
  const [moves, setMoves] = useState<StockMovementDTO[] | null>(null);
  const [fItem, setFItem] = useState("");
  const [fType, setFType] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await apiFetch<Summary>("/api/admin/stock/summary"));
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, []);

  const loadItems = useCallback(async () => {
    try {
      setItems(await apiFetch<StockItemDTO[]>("/api/admin/stock/items?all=1"));
      setError(null);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, []);

  const loadRecipes = useCallback(async () => {
    try {
      setRecipes(await apiFetch<RecipeSummaryDTO[]>("/api/admin/stock/recipes"));
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, []);

  const loadMoves = useCallback(async () => {
    const qs = new URLSearchParams();
    if (fItem) qs.set("itemId", fItem);
    if (fType) qs.set("type", fType);
    if (fFrom) qs.set("from", fFrom);
    if (fTo) qs.set("to", fTo);
    try {
      setMoves(await apiFetch<StockMovementDTO[]>(`/api/admin/stock/movements?${qs.toString()}`));
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, [fItem, fType, fFrom, fTo]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (summary?.enabled) {
      loadItems();
      loadRecipes();
    }
  }, [summary?.enabled, loadItems, loadRecipes]);

  useEffect(() => {
    if (summary?.enabled && tab === "moves") loadMoves();
  }, [summary?.enabled, tab, loadMoves]);

  async function setEnabled(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/admin/stock/enable", {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      await loadSummary();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function refreshAll() {
    await Promise.all([
      loadSummary(),
      loadItems(),
      loadRecipes(),
      tab === "moves" ? loadMoves() : Promise.resolve(),
    ]);
  }

  async function toggleActive(item: StockItemDTO) {
    setMenuFor(null);
    try {
      await apiFetch(`/api/admin/stock/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !item.active }),
      });
      await refreshAll();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function controlByUnits(r: RecipeSummaryDTO) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ itemId: string; reused: boolean }>(
        `/api/admin/stock/recipes/${r.productId}/simple`,
        { method: "POST" }
      );
      await refreshAll();
      setNotice(
        res.reused
          ? `"${r.name}" ahora descuenta 1 unidad del insumo que ya tenías con ese nombre.`
          : `Listo: creé el insumo "${r.name}" y cada venta descuenta 1 unidad. Cargá una entrada en "Insumos" para indicar cuántas tenés.`
      );
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  async function removeItem(item: StockItemDTO) {
    setMenuFor(null);
    if (!window.confirm(`¿Borrar "${item.name}"? Esto no se puede deshacer.`)) return;
    try {
      await apiFetch(`/api/admin/stock/items/${item.id}`, { method: "DELETE" });
      await refreshAll();
    } catch (err) {
      setError((err as ApiError).message);
    }
  }

  const visibleItems = useMemo(
    () => (items ?? []).filter((i) => showInactive || i.active),
    [items, showInactive]
  );
  const alerts = useMemo(() => {
    const act = (items ?? []).filter((i) => i.active);
    return {
      low: act.filter((i) => i.status === "LOW"),
      out: act.filter((i) => i.status === "OUT"),
    };
  }, [items]);

  // Botones de una fila (tabla en pantallas grandes, tarjeta en el celular).
  function renderActions(i: StockItemDTO) {
    return (
      <>
                        <div className="flex items-center justify-end gap-1.5">
                          {(["ENTRY", "WASTE", "ADJUSTMENT"] as const).map((t) => (
                            <button
                              key={t}
                              type="button"
                              disabled={!i.active}
                              onClick={() => setModal({ kind: "move", type: t, item: i })}
                              className="rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-40"
                            >
                              {t === "ENTRY" ? "Entrada" : t === "WASTE" ? "Merma" : "Ajustar"}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setMenuFor(menuFor === i.id ? null : i.id)}
                            aria-label="Más acciones"
                            className="rounded-md px-2 py-1 text-neutral-500 hover:bg-neutral-100"
                          >
                            ⋯
                          </button>
                        </div>
                        {menuFor === i.id && (
                          <>
                            <button
                              type="button"
                              aria-hidden="true"
                              tabIndex={-1}
                              className="fixed inset-0 z-10 cursor-default"
                              onClick={() => setMenuFor(null)}
                            />
                            <div className="absolute right-4 top-full z-20 mt-1 w-48 rounded-lg border border-neutral-200 bg-white p-1 text-left shadow-lg">
                              {i.active && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuFor(null);
                                    setModal({ kind: "move", type: "INTERNAL", item: i });
                                  }}
                                  className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-neutral-100"
                                >
                                  Consumo interno
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuFor(null);
                                  setModal({ kind: "item", item: i });
                                }}
                                className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-neutral-100"
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuFor(null);
                                  setFItem(i.id);
                                  setTab("moves");
                                }}
                                className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-neutral-100"
                              >
                                Ver historial
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleActive(i)}
                                className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-neutral-100"
                              >
                                {i.active ? "Desactivar" : "Activar"}
                              </button>
                              {!i.hasMovements && i.recipeCount === 0 && (
                                <button
                                  type="button"
                                  onClick={() => removeItem(i)}
                                  className="block w-full rounded-md px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                                >
                                  Borrar
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      
      </>
    );
  }

  // --- Módulo apagado ---
  if (summary && !summary.enabled) {
    return (
      <div className="mx-auto max-w-2xl">
        <h2 className="mb-2 text-2xl font-bold text-navy-900">Stock</h2>
        <div className="rounded-2xl border border-neutral-200 p-6">
          <p className="text-lg font-semibold text-neutral-900">
            Controlá las existencias de tu local
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-neutral-600">
            <li>Cargá tus insumos con su unidad, mínimo y costo.</li>
            <li>Registrá entradas de mercadería, mermas, consumo interno y ajustes por conteo.</li>
            <li>Mirá el stock actual y recibí alertas cuando algo está por acabarse.</li>
            <li>Cada movimiento queda en un historial: fecha, cantidad, quién lo cargó y por qué.</li>
          </ul>
          <p className="mt-3 text-xs text-neutral-500">
            Activarlo no cambia nada de cómo recibís pedidos. Podés desactivarlo cuando quieras
            sin perder lo cargado.
          </p>
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          <button
            type="button"
            onClick={() => setEnabled(true)}
            disabled={busy}
            className="mt-5 rounded-lg bg-brand-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
          >
            {busy ? "Activando..." : "Activar stock"}
          </button>
        </div>
      </div>
    );
  }

  if (!summary) {
    return <p className="text-neutral-500">{error ?? "Cargando..."}</p>;
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy-900">Stock</h2>
          <p className="text-sm text-neutral-500">
            Insumos, entradas, mermas y ajustes.
            {summary.startedAt &&
              ` Activo desde el ${new Date(summary.startedAt).toLocaleDateString("es-AR", { timeZone: AR_TZ })}.`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModal({ kind: "item", item: null })}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          + Nuevo insumo
        </button>
      </div>

      {(alerts.out.length > 0 || alerts.low.length > 0) && (
        <div
          className={
            "mb-5 rounded-xl border px-4 py-3 text-sm " +
            (alerts.out.length > 0
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-amber-200 bg-amber-50 text-amber-800")
          }
        >
          {alerts.out.length > 0 && (
            <p>
              <strong>Sin stock:</strong> {alerts.out.map((i) => i.name).join(", ")}.
            </p>
          )}
          {alerts.low.length > 0 && (
            <p>
              <strong>Stock bajo:</strong> {alerts.low.map((i) => i.name).join(", ")}.
            </p>
          )}
        </div>
      )}

      <div className="mb-5 flex gap-1 border-b border-neutral-200">
        {(
          [
            ["items", "Insumos"],
            ["recipes", "Recetas"],
            ["moves", "Movimientos"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium " +
              (tab === key
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-neutral-500 hover:text-neutral-800")
            }
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      {notice && (
        <p className="mb-4 rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">{notice}</p>
      )}

      {tab === "recipes" ? (
        <RecipesTab
          recipes={recipes}
          itemsCount={(items ?? []).filter((i) => i.active).length}
          onlyNoRecipe={onlyNoRecipe}
          setOnlyNoRecipe={setOnlyNoRecipe}
          onEdit={(r) => setRecipeFor({ productId: r.productId, name: r.name })}
          onControlByUnits={controlByUnits}
        />
      ) : tab === "items" ? (
        <div>
          {items === null ? (
            <p className="text-neutral-500">Cargando...</p>
          ) : visibleItems.length === 0 ? (
            <p className="rounded-2xl border border-neutral-200 px-4 py-10 text-center text-sm text-neutral-500">
              Todavía no cargaste insumos. Empezá con &quot;+ Nuevo insumo&quot;.
            </p>
          ) : (
            <>
            <ul className="space-y-3 sm:hidden">
              {visibleItems.map((i) => (
                <li
                  key={i.id}
                  className={
                    "relative rounded-2xl border p-4 " +
                    (i.active ? "border-neutral-200" : "border-neutral-200 bg-neutral-50 text-neutral-400")
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-neutral-900">
                      {i.name}
                      {!i.active && <span className="ml-2 text-xs font-normal">(inactivo)</span>}
                    </p>
                    <StatusBadge status={i.status} />
                  </div>
                  <p className="mt-1 text-sm text-neutral-600">
                    <span className="text-lg font-semibold tabular-nums text-neutral-900">{fmtQty(i.quantity)}</span>{" "}
                    {i.unitText}
                    {i.minQuantity > 0 && (
                      <span className="text-neutral-400"> · mínimo {fmtQty(i.minQuantity)} {i.unitText}</span>
                    )}
                  </p>
                  {i.lastCost != null && (
                    <p className="text-xs text-neutral-400">
                      Último costo {formatCurrency(i.lastCost)}/{i.unitText}
                    </p>
                  )}
                  <div className="mt-3">{renderActions(i)}</div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-2xl border border-neutral-200 sm:block">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="bg-neutral-50 text-neutral-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Insumo</th>
                    <th className="px-4 py-3 text-right font-medium">Stock</th>
                    <th className="px-4 py-3 text-right font-medium">Mínimo</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 text-right font-medium">Último costo</th>
                    <th className="px-4 py-3 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {visibleItems.map((i) => (
                    <tr key={i.id} className={i.active ? "" : "bg-neutral-50 text-neutral-400"}>
                      <td className="px-4 py-3 font-medium text-neutral-900">
                        {i.name}
                        {!i.active && <span className="ml-2 text-xs font-normal">(inactivo)</span>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {fmtQty(i.quantity)} <span className="text-neutral-400">{i.unitText}</span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                        {i.minQuantity > 0 ? `${fmtQty(i.minQuantity)} ${i.unitText}` : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={i.status} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-neutral-500">
                        {i.lastCost != null ? `${formatCurrency(i.lastCost)}/${i.unitText}` : "—"}
                      </td>
                      <td className="relative px-4 py-3 text-right">
                        {renderActions(i)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
          <label className="mt-3 flex items-center gap-2 text-sm text-neutral-500">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            Ver insumos inactivos
          </label>
        </div>
      ) : (
        <div>
          <div className="mb-4 flex flex-wrap items-end gap-3 text-sm">
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Insumo
              <select
                value={fItem}
                onChange={(e) => setFItem(e.target.value)}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-800"
              >
                <option value="">Todos</option>
                {(items ?? []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Tipo
              <select
                value={fType}
                onChange={(e) => setFType(e.target.value)}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-800"
              >
                <option value="">Todos</option>
                {Object.entries(TYPE_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Desde
              <input
                type="date"
                value={fFrom}
                onChange={(e) => setFFrom(e.target.value)}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-800"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-neutral-500">
              Hasta
              <input
                type="date"
                value={fTo}
                onChange={(e) => setFTo(e.target.value)}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-800"
              />
            </label>
            {(fItem || fType || fFrom || fTo) && (
              <button
                type="button"
                onClick={() => {
                  setFItem("");
                  setFType("");
                  setFFrom("");
                  setFTo("");
                }}
                className="pb-2 text-sm font-medium text-neutral-500 hover:underline"
              >
                Limpiar filtros
              </button>
            )}
          </div>

          {moves === null ? (
            <p className="text-neutral-500">Cargando...</p>
          ) : moves.length === 0 ? (
            <p className="rounded-2xl border border-neutral-200 px-4 py-10 text-center text-sm text-neutral-500">
              No hay movimientos para esos filtros.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-neutral-200">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-neutral-50 text-neutral-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Fecha</th>
                    <th className="px-4 py-3 font-medium">Insumo</th>
                    <th className="px-4 py-3 font-medium">Tipo</th>
                    <th className="px-4 py-3 text-right font-medium">Cantidad</th>
                    <th className="px-4 py-3 text-right font-medium">Saldo</th>
                    <th className="px-4 py-3 font-medium">Detalle</th>
                    <th className="px-4 py-3 font-medium">Cargó</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {moves.map((m) => (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                        {fmtWhen(m.occurredAt)}
                      </td>
                      <td className="px-4 py-3 font-medium text-neutral-900">{m.itemName}</td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            "rounded-full px-2 py-0.5 text-xs font-semibold " +
                            (TYPE_STYLE[m.type] ?? "bg-neutral-100 text-neutral-700")
                          }
                        >
                          {TYPE_LABEL[m.type] ?? m.type}
                        </span>
                      </td>
                      <td
                        className={
                          "whitespace-nowrap px-4 py-3 text-right tabular-nums font-medium " +
                          (m.delta > 0 ? "text-green-700" : "text-red-700")
                        }
                      >
                        {m.delta > 0 ? "+" : ""}
                        {fmtQty(m.delta)} {m.unitText}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-neutral-500">
                        {fmtQty(m.balanceAfter)} {m.unitText}
                      </td>
                      <td className="px-4 py-3 text-xs text-neutral-500">
                        {[
                          m.supplier,
                          m.reason ? REASON_LABEL[m.reason] ?? m.reason : null,
                          m.unitCost != null ? `${formatCurrency(m.unitCost)}/${m.unitText}` : null,
                          m.note,
                          m.orderNumber ? `Pedido #${m.orderNumber}` : m.orderId ? "Pedido" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-neutral-500">{m.userName ?? "Sistema"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-xs text-neutral-400">
            Se muestran los últimos 150 movimientos. Usá los filtros para acotar.
          </p>
        </div>
      )}

      <div className="mt-10 border-t border-neutral-200 pt-4 text-xs text-neutral-400">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                "¿Desactivar el control de stock? No se borra nada: insumos e historial se conservan."
              )
            ) {
              setEnabled(false);
            }
          }}
          className="font-medium text-neutral-500 hover:underline"
        >
          Desactivar el control de stock
        </button>
      </div>

      {recipeFor && (
        <RecipeModal
          productId={recipeFor.productId}
          productName={recipeFor.name}
          items={items ?? []}
          onClose={() => setRecipeFor(null)}
          onSaved={async () => {
            setRecipeFor(null);
            setNotice(null);
            await refreshAll();
          }}
        />
      )}
      {modal?.kind === "item" && (
        <ItemModal
          item={modal.item}
          onClose={() => setModal(null)}
          onSaved={async () => {
            setModal(null);
            await refreshAll();
          }}
        />
      )}
      {modal?.kind === "move" && (
        <MoveModal
          type={modal.type}
          item={modal.item}
          onClose={() => setModal(null)}
          onSaved={async () => {
            setModal(null);
            await refreshAll();
          }}
        />
      )}
    </div>
  );
}


function RecipesTab({
  recipes,
  itemsCount,
  onlyNoRecipe,
  setOnlyNoRecipe,
  onEdit,
  onControlByUnits,
}: {
  recipes: RecipeSummaryDTO[] | null;
  itemsCount: number;
  onlyNoRecipe: boolean;
  setOnlyNoRecipe: (v: boolean) => void;
  onEdit: (r: RecipeSummaryDTO) => void;
  onControlByUnits: (r: RecipeSummaryDTO) => void;
}) {
  if (recipes === null) return <p className="text-neutral-500">Cargando...</p>;

  const pending = recipes.filter((r) => r.lines === 0).length;
  const visible = recipes.filter((r) => !onlyNoRecipe || r.lines === 0);

  // "Sin costo" si ningún insumo de la receta tiene costo cargado (en vez de $ 0).
  const costText = (r: RecipeSummaryDTO) =>
    r.cost === null
      ? "—"
      : r.cost === 0 && r.missingCost > 0
        ? "Sin costo"
        : `${formatCurrency(Math.round(r.cost))}${r.missingCost > 0 ? "*" : ""}`;

  const margin = (r: RecipeSummaryDTO) =>
    r.cost !== null && r.missingCost === 0 && r.price > 0
      ? Math.round((1 - r.cost / r.price) * 100)
      : null;

  const status = (r: RecipeSummaryDTO) =>
    r.lines === 0 ? (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
        Sin receta
      </span>
    ) : (
      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">
        {r.lines} insumo{r.lines > 1 ? "s" : ""}
      </span>
    );

  const actions = (r: RecipeSummaryDTO) => (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => onEdit(r)}
        className="rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
      >
        {r.lines === 0 ? "Armar receta" : "Editar receta"}
      </button>
      {r.lines === 0 && (
        <button
          type="button"
          onClick={() => onControlByUnits(r)}
          title="Crea un insumo con el nombre del producto y descuenta 1 unidad por venta"
          className="rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
        >
          Controlar por unidades
        </button>
      )}
    </div>
  );

  return (
    <div>
      <p className="mb-4 text-sm text-neutral-500">
        La receta de cada producto indica qué insumos consume una unidad. Al entregar un
        pedido, esos insumos se descuentan solos del stock. Los productos sin receta no
        descuentan nada.
      </p>
      {itemsCount === 0 && (
        <p className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Primero cargá tus insumos en la pestaña &quot;Insumos&quot; (o usá &quot;Controlar por
          unidades&quot; en un producto, que crea el insumo por vos).
        </p>
      )}
      {recipes.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 px-4 py-10 text-center text-sm text-neutral-500">
          Todavía no tenés productos cargados.
        </p>
      ) : (
        <>
          {pending > 0 && (
            <p className="mb-3 text-sm text-amber-700">
              <strong>{pending}</strong> producto{pending > 1 ? "s" : ""} sin receta.
            </p>
          )}

          <ul className="space-y-3 sm:hidden">
            {visible.map((r) => (
              <li key={r.productId} className="rounded-2xl border border-neutral-200 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-neutral-900">{r.name}</p>
                    <p className="text-xs text-neutral-400">{r.categoryName}</p>
                  </div>
                  {status(r)}
                </div>
                {r.lines > 0 && (
                  <p className="mt-1 text-sm text-neutral-600">
                    Costo {costText(r)} · Precio {formatCurrency(r.price)}
                    {margin(r) !== null && ` · Margen ${margin(r)}%`}
                  </p>
                )}
                <div className="mt-3">{actions(r)}</div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-2xl border border-neutral-200 sm:block">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Producto</th>
                  <th className="px-4 py-3 font-medium">Receta</th>
                  <th className="px-4 py-3 text-right font-medium">Costo</th>
                  <th className="px-4 py-3 text-right font-medium">Precio</th>
                  <th className="px-4 py-3 text-right font-medium">Margen</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {visible.map((r) => (
                  <tr key={r.productId}>
                    <td className="px-4 py-3">
                      <span className="font-medium text-neutral-900">{r.name}</span>
                      <span className="block text-xs text-neutral-400">{r.categoryName}</span>
                    </td>
                    <td className="px-4 py-3">{status(r)}</td>
                    <td
                      className="px-4 py-3 text-right tabular-nums text-neutral-600"
                      title={r.missingCost > 0 ? `Faltan costos de ${r.missingCost} insumo(s)` : undefined}
                    >
                      {costText(r)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-neutral-600">
                      {formatCurrency(r.price)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-neutral-600">
                      {margin(r) !== null ? `${margin(r)}%` : "—"}
                    </td>
                    <td className="px-4 py-3">{actions(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm text-neutral-500">
            <input
              type="checkbox"
              checked={onlyNoRecipe}
              onChange={(e) => setOnlyNoRecipe(e.target.checked)}
            />
            Ver solo los productos sin receta
          </label>
          <p className="mt-2 text-xs text-neutral-400">
            * Al costo le faltan insumos que todavía no tienen costo cargado.
          </p>
        </>
      )}
    </div>
  );
}
