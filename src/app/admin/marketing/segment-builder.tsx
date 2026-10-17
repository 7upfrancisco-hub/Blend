"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import {
  CONSENT_CHANNEL_LABELS,
  type ConsentChannel,
} from "@/lib/marketing-shared";
import {
  CONDITION_LABELS,
  CONDITION_TYPES,
  EXCLUSION_LABELS,
  MAX_CONDITIONS,
  newCondition,
  type CatalogOptionsDTO,
  type ConditionType,
  type ExclusionReason,
  type PreviewDTO,
  type SegmentFilter,
} from "@/lib/marketing-segments-shared";
import ConditionEditor from "./condition-editor";

// Constructor de una audiencia: nombre, filtros con Y/O y una vista previa en vivo con los
// números reales del local. También sirve para explorar clientes sin guardar nada.

export interface BuilderInitial {
  // Con id se edita una audiencia guardada; sin id se crea una nueva.
  id?: string;
  name: string;
  description: string;
  filter: SegmentFilter;
}

const inputClass =
  "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export default function SegmentBuilder({
  initial,
  catalog,
  onClose,
  onSaved,
}: {
  initial: BuilderInitial;
  catalog: CatalogOptionsDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [filter, setFilter] = useState<SegmentFilter>(initial.filter);
  const [channel, setChannel] = useState<ConsentChannel | "">("EMAIL");
  const [preview, setPreview] = useState<PreviewDTO | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<ConditionType | "">("");
  // Para ignorar respuestas viejas si el usuario sigue tocando filtros.
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    const t = setTimeout(() => {
      apiFetch<PreviewDTO>("/api/admin/marketing/segments/preview", {
        method: "POST",
        body: JSON.stringify({ filter, channel: channel || null }),
      })
        .then((p) => {
          if (mine !== seq.current) return;
          setPreview(p);
          setPreviewError(null);
        })
        .catch((err: ApiError) => {
          if (mine !== seq.current) return;
          setPreview(null);
          setPreviewError(err.message);
        })
        .finally(() => {
          if (mine === seq.current) setLoading(false);
        });
    }, 400);
    return () => clearTimeout(t);
  }, [filter, channel]);

  function setCondition(index: number, c: SegmentFilter["conditions"][number]) {
    setFilter((f) => ({ ...f, conditions: f.conditions.map((x, i) => (i === index ? c : x)) }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(initial.id ? `/api/admin/marketing/segments/${initial.id}` : "/api/admin/marketing/segments", {
        method: initial.id ? "PATCH" : "POST",
        body: JSON.stringify({ name, description: description.trim() || null, filter }),
      });
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  const reasons = preview
    ? (Object.entries(preview.excluded) as [ExclusionReason, number][]).filter(([, n]) => n > 0)
    : [];

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-6" onClick={onClose}>
      <div
        className="my-auto w-full max-w-3xl rounded-2xl bg-white p-5 shadow-xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="text-lg font-bold text-navy-900">
            {initial.id ? "Editar audiencia" : "Nueva audiencia"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md px-2 py-0.5 text-xl leading-none text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            ×
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-neutral-600">
            Nombre
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              placeholder="Ej.: Clientes que dejaron de venir"
              className={inputClass + " mt-1 font-normal"}
            />
          </label>
          <label className="block text-xs font-semibold text-neutral-600">
            Descripción (opcional)
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={200}
              className={inputClass + " mt-1 font-normal"}
            />
          </label>
        </div>

        <div className="mt-5">
          <p className="mb-2 text-sm font-semibold text-navy-900">¿A quiénes querés llegar?</p>
          {filter.conditions.length > 1 && (
            <div className="mb-3 flex flex-wrap gap-4 text-sm text-neutral-700">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="match"
                  checked={filter.match === "all"}
                  onChange={() => setFilter((f) => ({ ...f, match: "all" }))}
                />
                Que cumplan <strong>todos</strong> los filtros (Y)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="match"
                  checked={filter.match === "any"}
                  onChange={() => setFilter((f) => ({ ...f, match: "any" }))}
                />
                Que cumplan <strong>alguno</strong> (O)
              </label>
            </div>
          )}

          {filter.conditions.length === 0 && (
            <p className="mb-3 rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
              Sin filtros, la audiencia son todos tus clientes. Agregá filtros para acotarla.
            </p>
          )}

          <div className="flex flex-col gap-2">
            {filter.conditions.map((c, i) => (
              <ConditionEditor
                key={i}
                condition={c}
                catalog={catalog}
                onChange={(next) => setCondition(i, next)}
                onRemove={() =>
                  setFilter((f) => ({ ...f, conditions: f.conditions.filter((_, idx) => idx !== i) }))
                }
              />
            ))}
          </div>

          {filter.conditions.length < MAX_CONDITIONS && (
            <select
              aria-label="Agregar filtro"
              value={adding}
              onChange={(e) => {
                const type = e.target.value as ConditionType | "";
                if (!type) return;
                setFilter((f) => ({ ...f, conditions: [...f.conditions, newCondition(type)] }));
                setAdding("");
              }}
              className="mt-3 rounded-lg border border-dashed border-neutral-400 bg-white px-3 py-2 text-sm font-semibold text-neutral-700"
            >
              <option value="">+ Agregar filtro…</option>
              {CONDITION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CONDITION_LABELS[t]}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="mt-6 rounded-2xl border border-neutral-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-navy-900">Vista previa con tus datos reales</p>
            <label className="flex items-center gap-2 text-xs font-semibold text-neutral-600">
              ¿Para qué canal?
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as ConsentChannel | "")}
                className="rounded-lg border border-neutral-300 px-2 py-1 text-sm font-normal"
              >
                <option value="EMAIL">Email</option>
                <option value="WHATSAPP">WhatsApp</option>
                <option value="">Sin elegir canal</option>
              </select>
            </label>
          </div>

          {previewError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{previewError}</p>}

          {!previewError && !preview && <p className="mt-3 text-sm text-neutral-500">Calculando...</p>}

          {preview && (
            <div className={loading ? "opacity-60" : ""}>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-neutral-50 p-3">
                  <p className="text-2xl font-bold text-navy-900">{preview.matched.toLocaleString("es-AR")}</p>
                  <p className="text-xs text-neutral-600">
                    de {preview.totalCustomers.toLocaleString("es-AR")} clientes cumplen los filtros
                  </p>
                </div>
                {preview.eligible !== null && preview.channel && (
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <p className="text-2xl font-bold text-emerald-800">{preview.eligible.toLocaleString("es-AR")}</p>
                    <p className="text-xs text-emerald-800">
                      pueden recibir promociones por {CONSENT_CHANNEL_LABELS[preview.channel].toLowerCase()}
                    </p>
                  </div>
                )}
              </div>

              {preview.channel && preview.matched > 0 && reasons.length > 0 && (
                <div className="mt-3 text-sm text-neutral-700">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Quedan afuera ({preview.matched - (preview.eligible ?? 0)})
                  </p>
                  <ul className="mt-1 space-y-0.5">
                    {reasons.map(([reason, n]) => (
                      <li key={reason}>
                        {n} · {EXCLUSION_LABELS[reason]}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.matched === 0 ? (
                <p className="mt-3 text-sm text-neutral-600">Ningún cliente cumple estos filtros.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500">
                        <th className="py-1.5 pr-3 font-medium">Cliente</th>
                        <th className="py-1.5 pr-3 text-right font-medium">Pedidos</th>
                        <th className="py-1.5 pr-3 text-right font-medium">Gastó</th>
                        <th className="py-1.5 pr-3 font-medium">Último pedido</th>
                        {preview.channel && <th className="py-1.5 font-medium">Promociones</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.customers.map((c) => (
                        <tr key={c.id} className="border-b border-neutral-100 last:border-0">
                          <td className="py-1.5 pr-3 font-medium text-neutral-900">{c.name}</td>
                          <td className="py-1.5 pr-3 text-right text-neutral-700">{c.ordersCount}</td>
                          <td className="py-1.5 pr-3 text-right text-neutral-700">{formatCurrency(c.totalSpent)}</td>
                          <td className="py-1.5 pr-3 text-neutral-600">{fmtDate(c.lastOrderAt)}</td>
                          {preview.channel && (
                            <td className="py-1.5 text-xs">
                              {c.eligible ? (
                                <span className="font-semibold text-emerald-700">Puede recibir</span>
                              ) : (
                                <span className="text-neutral-500">{c.reason ? EXCLUSION_LABELS[c.reason] : ""}</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {preview.matched > preview.limit && (
                    <p className="mt-2 text-xs text-neutral-500">
                      Mostrando los primeros {preview.limit} de {preview.matched.toLocaleString("es-AR")}.
                    </p>
                  )}
                </div>
              )}
              <p className="mt-3 text-xs text-neutral-500">
                Cuenta solo pedidos entregados. La audiencia se recalcula cada vez que la abrís: guarda los
                filtros, no la lista de clientes.
              </p>
            </div>
          )}
        </div>

        {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-neutral-50"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving || !name.trim()}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
          >
            {saving ? "Guardando..." : initial.id ? "Guardar cambios" : "Guardar audiencia"}
          </button>
        </div>
      </div>
    </div>
  );
}
