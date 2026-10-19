"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { whatsappLink, normalizeArPhone } from "@/lib/phone";

// Clientes para atención (cocina): buscar por nombre o teléfono y contactar por WhatsApp, con
// las direcciones y observaciones de entrega para poder atender. Sin cantidad de compras, gasto,
// historial ni ninguna otra cifra, y sin forma de listar o exportar la base.

type Found = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  addresses: string[];
  notes: string[];
};

const MIN_SEARCH = 3;

export default function ClientesAtencionClient() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const term = q.trim();
  const ready = term.length >= MIN_SEARCH;

  useEffect(() => {
    if (!ready) {
      setRows(null);
      setError(null);
      return;
    }
    let alive = true;
    const id = setTimeout(() => {
      apiFetch<Found[]>(`/api/admin/customers-lookup?search=${encodeURIComponent(term)}`)
        .then((r) => {
          if (!alive) return;
          setRows(r);
          setError(null);
        })
        .catch((err: ApiError) => alive && setError(err.message));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [term, ready]);

  return (
    <div>
      <h2 className="mb-2 text-2xl font-bold text-navy-900">Clientes</h2>
      <p className="mb-5 max-w-2xl text-sm text-neutral-500">
        Buscá a un cliente por nombre o teléfono para atenderlo o escribirle por WhatsApp.
      </p>

      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Nombre o teléfono (mínimo 3 caracteres)"
        autoFocus
        className="mb-5 w-full max-w-md rounded-lg border border-neutral-300 px-4 py-2 text-sm focus:border-brand-500 focus:outline-none"
      />

      {error && <p className="mb-4 max-w-2xl rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {!ready ? (
        <p className="text-sm text-neutral-400">Escribí para buscar.</p>
      ) : rows === null ? (
        <p className="text-neutral-500">Buscando...</p>
      ) : rows.length === 0 ? (
        <p className="text-neutral-500">No hay clientes que coincidan.</p>
      ) : (
        <ul className="max-w-2xl divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white shadow-sm">
          {rows.map((c) => {
            const link = whatsappLink(c.phone, `Hola ${c.firstName}, `);
            return (
              <li key={c.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-neutral-900">
                      {c.firstName} {c.lastName}
                    </p>
                    <p className="text-sm text-neutral-500">{c.phone}</p>
                  </div>
                  {link ? (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700"
                    >
                      WhatsApp
                    </a>
                  ) : (
                    <span className="text-xs text-neutral-400" title={normalizeArPhone(c.phone) ? undefined : "Teléfono no válido para WhatsApp"}>
                      Sin WhatsApp
                    </span>
                  )}
                </div>
                {c.addresses.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium uppercase tracking-wide text-neutral-400">Direcciones</p>
                    <ul className="text-sm text-neutral-700">
                      {c.addresses.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.notes.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium uppercase tracking-wide text-neutral-400">Observaciones de entrega</p>
                    <ul className="text-sm italic text-neutral-600">
                      {c.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
