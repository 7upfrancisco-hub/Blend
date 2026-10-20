"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { ENTITY_TYPE_LABELS, describeAudit, type AuditEntryDTO } from "@/lib/audit-shared";
import type { UserListItem } from "@/lib/users";

const AR_TZ = "America/Argentina/Buenos_Aires";

function fmt(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("es-AR", { timeZone: AR_TZ, day: "2-digit", month: "2-digit", year: "2-digit" });
  const time = d.toLocaleTimeString("es-AR", { timeZone: AR_TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `${day} ${time}`;
}

const ROLE_TAG = { MANAGER: "Gerente", KITCHEN: "Cocina" } as const;

export default function AuditoriaClient() {
  const [entries, setEntries] = useState<AuditEntryDTO[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [users, setUsers] = useState<UserListItem[]>([]);
  const [type, setType] = useState("");
  const [user, setUser] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const query = useCallback(
    (cursor?: string) => {
      const sp = new URLSearchParams();
      if (type) sp.set("type", type);
      if (user) sp.set("user", user);
      if (q.trim()) sp.set("q", q.trim());
      if (from) sp.set("from", from);
      if (to) sp.set("to", to);
      if (cursor) sp.set("cursor", cursor);
      return apiFetch<{ entries: AuditEntryDTO[]; nextCursor: string | null }>(`/api/admin/audit?${sp}`);
    },
    [type, user, q, from, to]
  );

  // Cada cambio de filtro vuelve a la primera página (con un respiro al escribir el texto).
  useEffect(() => {
    setEntries(null);
    const id = setTimeout(() => {
      query()
        .then((r) => {
          setEntries(r.entries);
          setNext(r.nextCursor);
          setError(null);
        })
        .catch((err: ApiError) => setError(err.message));
    }, 250);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    apiFetch<UserListItem[]>("/api/admin/users").then(setUsers).catch(() => {});
  }, []);

  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    try {
      const r = await query(next);
      setEntries((prev) => [...(prev ?? []), ...r.entries]);
      setNext(r.nextCursor);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div>
      <h2 className="mb-2 text-2xl font-bold text-navy-900">Auditoría</h2>
      <p className="mb-6 max-w-2xl text-sm text-neutral-500">
        Quién hizo cada cosa en el local: pedidos (carga, estados, cobros, cancelaciones, ediciones), usuarios y
        configuración. El registro solo se puede leer: nadie puede modificarlo ni borrarlo.
      </p>

      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
        <Filter label="Tipo">
          <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls}>
            <option value="">Todos</option>
            {Object.entries(ENTITY_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Filter>
        <Filter label="Persona">
          <select value={user} onChange={(e) => setUser(e.target.value)} className={inputCls}>
            <option value="">Todas</option>
            {users.map((u) => (
              <option key={u.id} value={u.username}>
                {u.name ?? u.username}
              </option>
            ))}
          </select>
        </Filter>
        <Filter label="Pedido o usuario">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej: #12" className={inputCls + " w-36"} />
        </Filter>
        <Filter label="Desde">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
        </Filter>
        <Filter label="Hasta">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
        </Filter>
        {(type || user || q || from || to) && (
          <button
            onClick={() => {
              setType("");
              setUser("");
              setQ("");
              setFrom("");
              setTo("");
            }}
            className="pb-2 text-sm font-medium text-neutral-500 hover:underline"
          >
            Limpiar filtros
          </button>
        )}
      </div>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {entries === null ? (
        <p className="text-neutral-500">Cargando...</p>
      ) : entries.length === 0 ? (
        <p className="text-neutral-500">No hay registros con esos filtros.</p>
      ) : (
        <>
          <ul className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white shadow-sm">
            {entries.map((e) => {
              const { title, detail } = describeAudit(e);
              return (
                <li key={e.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 px-5 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-neutral-900">{title}</p>
                    {detail && <p className="text-sm text-neutral-500">{detail}</p>}
                  </div>
                  <div className="shrink-0 text-right text-xs text-neutral-400">
                    <p>{fmt(e.createdAt)}</p>
                    <p className="text-neutral-600">
                      {e.actorName}
                      {e.actorRole && <span className="text-neutral-400"> · {ROLE_TAG[e.actorRole]}</span>}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          {next && (
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="mt-4 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60"
            >
              {loadingMore ? "Cargando..." : "Ver más"}
            </button>
          )}
        </>
      )}
    </div>
  );
}

const inputCls = "rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-neutral-500">{label}</label>
      {children}
    </div>
  );
}
