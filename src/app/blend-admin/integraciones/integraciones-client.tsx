"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import BlendAdminHeader from "@/components/BlendAdminHeader";
import { fmtDay } from "@/lib/billing-shared";
import type { CatalogItemDTO, IntegrationRequestDTO } from "@/lib/integrations-shared";

// Integraciones pagas (Fase 34): el catálogo (nombre, descripción y precio de
// cada una) y las solicitudes de los locales que esperan confirmación. La
// activación, la prueba gratuita y el precio propio se manejan en la ficha de
// cada local.

interface IntegrationsResponse {
  catalog: CatalogItemDTO[];
  requests: IntegrationRequestDTO[];
}

export default function IntegracionesClient() {
  const [data, setData] = useState<IntegrationsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    apiFetch<IntegrationsResponse>("/api/blend-admin/integrations")
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }

  useEffect(load, []);

  return (
    <div>
      <BlendAdminHeader />

      <main className="mx-auto max-w-5xl px-6 py-10">
        <h2 className="mb-1 text-2xl font-bold text-navy-900">Integraciones</h2>
        <p className="mb-6 text-sm text-neutral-500">
          Funciones extra que se cobran aparte del plan, como una línea de la factura
          mensual. Cada local las pide y vos las confirmás.
        </p>

        {error && (
          <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
        )}

        {!data ? (
          !error && <p className="text-neutral-500">Cargando...</p>
        ) : (
          <div className="flex flex-col gap-8">
            <section>
              <h3 className="mb-3 text-lg font-bold text-navy-900">
                Solicitudes pendientes
                {data.requests.length > 0 && (
                  <span className="ml-2 rounded-full bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">
                    {data.requests.length}
                  </span>
                )}
              </h3>
              {data.requests.length === 0 ? (
                <p className="text-sm text-neutral-400">
                  No hay solicitudes esperando confirmación.
                </p>
              ) : (
                <ul className="divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white shadow-sm">
                  {data.requests.map((r) => (
                    <li
                      key={`${r.tenantId}-${r.key}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                    >
                      <div>
                        <p className="text-sm font-semibold text-neutral-900">{r.tenantName}</p>
                        <p className="text-xs text-neutral-500">
                          Pidió {r.name}
                          {r.requestedAt ? ` el ${fmtDay(r.requestedAt)}` : ""}
                        </p>
                      </div>
                      <Link
                        href={`/blend-admin/tenants/${r.tenantId}#integraciones`}
                        className="rounded-lg bg-navy-800 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-navy-900"
                      >
                        Revisar y confirmar
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="mb-3 text-lg font-bold text-navy-900">Catálogo</h3>
              <div className="flex flex-col gap-4">
                {data.catalog.map((item) => (
                  <CatalogEditor key={item.key} item={item} onSaved={load} />
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function CatalogEditor({ item, onSaved }: { item: CatalogItemDTO; onSaved: () => void }) {
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState(item.description);
  const [price, setPrice] = useState(String(item.price));
  const [visible, setVisible] = useState(item.visible);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      await apiFetch(`/api/blend-admin/integrations/${item.key}`, {
        method: "PUT",
        body: JSON.stringify({
          name,
          description,
          price: Number(price.replace(",", ".")) || 0,
          visible,
        }),
      });
      setMsg({ ok: true, text: "Guardado." });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: (err as ApiError).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">Nombre</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">Precio por mes ($)</label>
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-sm font-medium text-neutral-700">Descripción (la ve el local)</label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          maxLength={600}
          className="rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
        Visible en el catálogo de los locales
      </label>
      <p className="text-xs text-neutral-400">
        El precio rige para las facturas que se generen de acá en adelante; las ya emitidas
        no cambian. Podés ponerle un precio distinto a un local desde su ficha.
      </p>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="rounded-lg bg-navy-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-900 disabled:opacity-60"
        >
          {saving ? "Guardando..." : "Guardar"}
        </button>
        {msg && (
          <span className={"text-sm " + (msg.ok ? "text-green-700" : "text-red-600")}>
            {msg.text}
          </span>
        )}
      </div>
    </form>
  );
}
