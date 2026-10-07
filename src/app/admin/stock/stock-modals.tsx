"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { StockItemDTO } from "@/lib/stock";
import {
  ALL_UNITS,
  REASON_LABEL,
  UNIT_FACTOR,
  UNIT_FAMILY,
  UNIT_NAME,
  fmtQty,
  parseNum,
  todayAR,
  type Unit,
} from "./stock-shared";

export type MoveType = "ENTRY" | "WASTE" | "INTERNAL" | "ADJUSTMENT";

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-md sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-neutral-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md px-2 py-1 text-neutral-500 hover:bg-neutral-100"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const inputCls =
  "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-neutral-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-neutral-400">{hint}</span>}
    </label>
  );
}

export function Actions({
  saving,
  label,
  onClose,
  disabled,
}: {
  saving: boolean;
  label: string;
  onClose: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="mt-5 flex gap-3">
      <button
        type="submit"
        disabled={saving || disabled}
        className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {saving ? "Guardando..." : label}
      </button>
      <button
        type="button"
        onClick={onClose}
        className="text-sm font-medium text-neutral-500 hover:underline"
      >
        Cancelar
      </button>
    </div>
  );
}

// --- Nuevo insumo / editar ---------------------------------------------------

export function ItemModal({
  item,
  onClose,
  onSaved,
}: {
  item: StockItemDTO | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState<Unit>((item?.unit as Unit) ?? "KG");
  const [unitLabel, setUnitLabel] = useState(item?.unitLabel ?? "");
  const [min, setMin] = useState(item && item.minQuantity > 0 ? String(item.minQuantity) : "");
  const [cost, setCost] = useState(item?.lastCost != null ? String(item.lastCost) : "");
  const [initial, setInitial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Con historial, solo se puede cambiar entre unidades del mismo tipo.
  const unitOptions =
    item?.hasMovements ? ALL_UNITS.filter((u) => UNIT_FAMILY[u] === UNIT_FAMILY[item.unit as Unit]) : ALL_UNITS;
  const unitWord = unit === "UNIT" ? unitLabel.trim() || "unidad" : UNIT_NAME[unit].match(/\((.*)\)/)?.[1] ?? "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const minN = parseNum(min);
    const costN = parseNum(cost);
    const initN = parseNum(initial);
    if (min.trim() && (minN === null || minN < 0)) return setError("El mínimo no es válido.");
    if (cost.trim() && (costN === null || costN < 0)) return setError("El costo no es válido.");
    if (initial.trim() && (initN === null || initN < 0)) return setError("El stock inicial no es válido.");

    setSaving(true);
    setError(null);
    try {
      if (item) {
        await apiFetch(`/api/admin/stock/items/${item.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name,
            unit,
            unitLabel: unit === "UNIT" ? unitLabel.trim() || null : null,
            minQuantity: minN ?? 0,
            lastCost: costN,
          }),
        });
      } else {
        await apiFetch("/api/admin/stock/items", {
          method: "POST",
          body: JSON.stringify({
            name,
            unit,
            ...(unit === "UNIT" && unitLabel.trim() ? { unitLabel: unitLabel.trim() } : {}),
            minQuantity: minN ?? 0,
            ...(initN ? { initialQuantity: initN } : {}),
            ...(costN !== null ? { lastCost: costN } : {}),
          }),
        });
      }
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
      setSaving(false);
    }
  }

  return (
    <Modal title={item ? "Editar insumo" : "Nuevo insumo"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nombre">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Carne, pan brioche, cheddar..."
            className={inputCls}
            autoFocus
          />
        </Field>
        <Field
          label="Se controla en"
          hint={
            item?.hasMovements
              ? "Ya tiene movimientos: solo podés cambiar entre unidades del mismo tipo."
              : undefined
          }
        >
          <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className={inputCls}>
            {unitOptions.map((u) => (
              <option key={u} value={u}>
                {UNIT_NAME[u]}
              </option>
            ))}
          </select>
        </Field>
        {unit === "UNIT" && (
          <Field label="¿Cómo se llama la unidad?" hint="Opcional: feta, porción, lata, bolsa...">
            <input
              value={unitLabel}
              onChange={(e) => setUnitLabel(e.target.value)}
              maxLength={20}
              className={inputCls}
            />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Stock mínimo (${unitWord})`} hint="Avisa al llegar acá. Vacío = sin aviso.">
            <input
              value={min}
              onChange={(e) => setMin(e.target.value)}
              inputMode="decimal"
              className={inputCls}
            />
          </Field>
          <Field label={`Costo por ${unitWord} ($)`} hint="Opcional.">
            <input
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              inputMode="decimal"
              className={inputCls}
            />
          </Field>
        </div>
        {!item && (
          <Field label={`Stock inicial (${unitWord})`} hint="Lo que hay hoy. Queda registrado como un ajuste.">
            <input
              value={initial}
              onChange={(e) => setInitial(e.target.value)}
              inputMode="decimal"
              className={inputCls}
            />
          </Field>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Actions saving={saving} label={item ? "Guardar cambios" : "Crear insumo"} onClose={onClose} disabled={!name.trim()} />
      </form>
    </Modal>
  );
}

// --- Entrada / merma / consumo interno / ajuste --------------------------------

const MOVE_TITLE: Record<MoveType, string> = {
  ENTRY: "Entrada de mercadería",
  WASTE: "Registrar merma",
  INTERNAL: "Consumo interno",
  ADJUSTMENT: "Ajuste por conteo físico",
};

export function MoveModal({
  type,
  item,
  onClose,
  onSaved,
}: {
  type: MoveType;
  item: StockItemDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const base = item.unit as Unit;
  const family = ALL_UNITS.filter((u) => UNIT_FAMILY[u] === UNIT_FAMILY[base]);
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState<Unit>(base);
  const [cost, setCost] = useState("");
  const [supplier, setSupplier] = useState("");
  const [reason, setReason] = useState("EXPIRED");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayAR());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const qtyN = parseNum(qty);
  const shownUnit = (u: Unit) => (u === "UNIT" ? item.unitText : UNIT_NAME[u].match(/\((.*)\)/)?.[1] ?? "");

  // Ajuste: cuánto cambia el stock respecto de lo que hay ahora.
  const diff =
    type === "ADJUSTMENT" && qtyN !== null
      ? (qtyN * UNIT_FACTOR[unit]) / UNIT_FACTOR[base] - item.quantity
      : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (qtyN === null || qtyN < 0 || (type !== "ADJUSTMENT" && qtyN <= 0)) {
      return setError(type === "ADJUSTMENT" ? "Ingresá cuánto hay realmente." : "Ingresá una cantidad mayor a cero.");
    }
    const costN = parseNum(cost);
    if (cost.trim() && (costN === null || costN < 0)) return setError("El costo no es válido.");

    setSaving(true);
    setError(null);
    try {
      await apiFetch("/api/admin/stock/movements", {
        method: "POST",
        body: JSON.stringify({
          itemId: item.id,
          type,
          quantity: qtyN,
          unit,
          ...(type === "ENTRY" && costN !== null ? { unitCost: costN } : {}),
          ...(type === "ENTRY" && supplier.trim() ? { supplier: supplier.trim() } : {}),
          ...(type === "WASTE" ? { reason } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          // Solo si la fecha no es hoy: si es hoy, el servidor usa el momento actual.
          ...(type === "ENTRY" && date && date !== todayAR()
            ? { occurredAt: `${date}T12:00:00-03:00` }
            : {}),
        }),
      });
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`${MOVE_TITLE[type]} · ${item.name}`} onClose={onClose}>
      <p className="mb-4 text-sm text-neutral-500">
        Hay <strong className="text-neutral-800">{fmtQty(item.quantity)} {item.unitText}</strong>
        {item.minQuantity > 0 && <> · mínimo {fmtQty(item.minQuantity)} {item.unitText}</>}.
      </p>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label={type === "ADJUSTMENT" ? "¿Cuánto hay realmente?" : "Cantidad"}>
              <input
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                inputMode="decimal"
                className={inputCls}
                autoFocus
              />
            </Field>
          </div>
          {family.length > 1 ? (
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value as Unit)}
              aria-label="Unidad"
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            >
              {family.map((u) => (
                <option key={u} value={u}>
                  {shownUnit(u)}
                </option>
              ))}
            </select>
          ) : (
            <span className="pb-2 text-sm text-neutral-500">{item.unitText}</span>
          )}
        </div>

        {type === "ADJUSTMENT" && diff !== null && (
          <p
            className={
              "rounded-lg px-3 py-2 text-sm " +
              (Math.abs(diff) < 0.0005
                ? "bg-neutral-100 text-neutral-600"
                : diff > 0
                  ? "bg-green-50 text-green-800"
                  : "bg-red-50 text-red-800")
            }
          >
            {Math.abs(diff) < 0.0005
              ? "Coincide con el stock actual: no hay nada que ajustar."
              : `El stock ${diff > 0 ? "sube" : "baja"} ${fmtQty(Math.abs(diff))} ${item.unitText} (de ${fmtQty(item.quantity)} a ${fmtQty(item.quantity + diff)}).`}
          </p>
        )}

        {type === "ENTRY" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`Costo por ${shownUnit(unit)} ($)`} hint="Opcional. Actualiza el último costo.">
                <input
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  inputMode="decimal"
                  className={inputCls}
                />
              </Field>
              <Field label="Fecha de la compra">
                <input
                  type="date"
                  value={date}
                  max={todayAR()}
                  onChange={(e) => setDate(e.target.value)}
                  className={inputCls}
                />
              </Field>
            </div>
            <Field label="Proveedor" hint="Opcional.">
              <input
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                maxLength={80}
                className={inputCls}
              />
            </Field>
          </>
        )}

        {type === "WASTE" && (
          <Field label="Motivo">
            <select value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls}>
              {Object.entries(REASON_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Observación" hint="Opcional.">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputCls} />
        </Field>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <Actions
          saving={saving}
          label={type === "ADJUSTMENT" ? "Ajustar stock" : "Registrar"}
          onClose={onClose}
          disabled={type === "ADJUSTMENT" && diff !== null && Math.abs(diff) < 0.0005}
        />
      </form>
    </Modal>
  );
}
