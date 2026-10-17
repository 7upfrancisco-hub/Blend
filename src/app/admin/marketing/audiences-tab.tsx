"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import {
  describeFilter,
  type NameLookup,
  type SegmentDTO,
  type SegmentFilter,
  type SegmentsListDTO,
} from "@/lib/marketing-segments-shared";
import SegmentBuilder, { type BuilderInitial } from "./segment-builder";

// Pestaña "Audiencias": las sugeridas, las propias y el constructor.

const EMPTY_FILTER: SegmentFilter = { match: "all", conditions: [] };

export default function AudiencesTab() {
  const [data, setData] = useState<SegmentsListDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [builder, setBuilder] = useState<BuilderInitial | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<SegmentsListDTO>("/api/admin/marketing/segments")
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err: ApiError) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const names = useMemo<NameLookup>(
    () => ({
      products: Object.fromEntries((data?.catalog.products ?? []).map((p) => [p.id, p.name])),
      categories: Object.fromEntries((data?.catalog.categories ?? []).map((c) => [c.id, c.name])),
    }),
    [data]
  );

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
      setConfirmDelete(null);
    }
  }

  function openSegment(s: SegmentDTO) {
    if (!s.filter) return;
    setBuilder({ id: s.id, name: s.name, description: s.description ?? "", filter: s.filter });
  }

  if (!data) {
    return error ? (
      <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
    ) : (
      <p className="text-neutral-500">Cargando...</p>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-navy-900">Mis audiencias</h3>
            <p className="text-sm text-neutral-500">
              Grupos de clientes definidos por filtros. Se recalculan con tus datos cada vez que los abrís.
            </p>
          </div>
          <button
            onClick={() => setBuilder({ name: "", description: "", filter: EMPTY_FILTER })}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Nueva audiencia
          </button>
        </div>

        {data.segments.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
            Todavía no guardaste ninguna audiencia. Probá con una de las sugeridas de abajo o creá una
            nueva.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.segments.map((s) => (
              <li key={s.id} className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-navy-900">{s.name}</p>
                    {s.description && <p className="text-sm text-neutral-600">{s.description}</p>}
                    <p className="mt-1 text-sm text-neutral-600">
                      {s.filter ? (
                        describeFilter(s.filter, names)
                      ) : (
                        <span className="text-red-700">
                          Los filtros de esta audiencia ya no se pueden leer. No se calcula ni se puede usar.
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold text-navy-900">
                      {s.matched === null ? "—" : s.matched.toLocaleString("es-AR")}
                    </p>
                    <p className="text-xs text-neutral-500">clientes hoy</p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {confirmDelete === s.id ? (
                    <>
                      <span className="self-center text-sm text-neutral-700">
                        ¿Eliminar &ldquo;{s.name}&rdquo;? No borra clientes.
                      </span>
                      <button
                        disabled={busy === s.id}
                        onClick={() =>
                          run(s.id, () => apiFetch(`/api/admin/marketing/segments/${s.id}`, { method: "DELETE" }))
                        }
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Sí, eliminar
                      </button>
                      <button
                        onClick={() => setConfirmDelete(null)}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        disabled={!s.filter}
                        onClick={() => openSegment(s)}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        Ver y editar
                      </button>
                      <button
                        disabled={!s.filter || busy === s.id}
                        onClick={() =>
                          run(s.id, () =>
                            apiFetch(`/api/admin/marketing/segments/${s.id}/duplicate`, { method: "POST" })
                          )
                        }
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        Duplicar
                      </button>
                      <button
                        onClick={() => setConfirmDelete(s.id)}
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        Eliminar
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-lg font-bold text-navy-900">Audiencias sugeridas</h3>
        <p className="mb-3 text-sm text-neutral-500">
          Puntos de partida con tus números de hoy. Abrilas para ver quiénes son y guardalas como propias.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {data.presets.map((p) => (
            <div key={p.key} className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <p className="font-bold text-navy-900">{p.name}</p>
                <p className="text-xl font-bold text-navy-900">{p.matched.toLocaleString("es-AR")}</p>
              </div>
              <p className="mt-1 flex-1 text-sm text-neutral-600">{p.description}</p>
              <button
                onClick={() => setBuilder({ name: p.name, description: p.description, filter: p.filter })}
                className="mt-3 self-start rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                Ver clientes y guardar
              </button>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-neutral-500">
          Cuentan solo pedidos entregados. &ldquo;Cumpleaños&rdquo; no está porque Blend no pide la fecha de
          nacimiento de los clientes.
        </p>
      </section>

      {builder && (
        <SegmentBuilder
          initial={builder}
          catalog={data.catalog}
          onClose={() => setBuilder(null)}
          onSaved={() => {
            setBuilder(null);
            load();
          }}
        />
      )}
    </div>
  );
}
