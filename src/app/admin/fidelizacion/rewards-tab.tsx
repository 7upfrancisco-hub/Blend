"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { fmtDay } from "@/lib/billing-shared";
import { formatCurrency } from "@/types";
import {
  type LoyaltyRewardState,
  LOYALTY_REWARD_STATE_LABELS,
  rewardBoth,
} from "@/lib/loyalty-shared";
import { type LoyaltyRewardsPageDTO, prettyPhone } from "@/lib/loyalty-panel-shared";

// Beneficios emitidos (spec V1, punto 1.1): disponibles, utilizados, vencidos y
// anulados, con quién los tiene y en qué pedido se usaron.

type Filter = "ALL" | LoyaltyRewardState;

const FILTERS: { id: Filter; label: string }[] = [
  { id: "ALL", label: "Todos" },
  { id: "AVAILABLE", label: "Disponibles" },
  { id: "USED", label: "Utilizados" },
  { id: "EXPIRED", label: "Vencidos" },
  { id: "CANCELLED", label: "Anulados" },
];

const STATE_STYLES: Record<LoyaltyRewardState, string> = {
  AVAILABLE: "bg-green-100 text-green-700",
  USED: "bg-sky-100 text-sky-700",
  EXPIRED: "bg-neutral-200 text-neutral-600",
  CANCELLED: "bg-red-100 text-red-700",
};

export default function RewardsTab() {
  const [data, setData] = useState<LoyaltyRewardsPageDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<Filter>("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Cambiar el filtro o la búsqueda vuelve a la primera página.
  useEffect(() => setPage(1), [state, search]);

  useEffect(() => {
    const t = setTimeout(() => {
      apiFetch<LoyaltyRewardsPageDTO>(
        `/api/admin/loyalty/rewards?state=${state}&page=${page}&search=${encodeURIComponent(search)}`
      )
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((err: ApiError) => setError(err.message));
    }, 250);
    return () => clearTimeout(t);
  }, [state, page, search]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setState(f.id)}
              className={
                "rounded-lg border px-3 py-1.5 text-sm font-medium transition " +
                (state === f.id
                  ? "border-navy-800 bg-navy-800 text-white"
                  : "border-neutral-300 text-neutral-600 hover:bg-neutral-50")
              }
            >
              {f.label}
            </button>
          ))}
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por cliente o teléfono..."
          className="w-full max-w-xs rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
        />
      </div>

      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {!data ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : data.rows.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
          No hay beneficios con ese filtro.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Beneficio</th>
                  <th className="px-4 py-3 font-medium">Estado</th>
                  <th className="px-4 py-3 font-medium">Emitido</th>
                  <th className="px-4 py-3 font-medium">Vence</th>
                  <th className="px-4 py-3 font-medium">Uso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3">
                      <span className="font-medium text-neutral-900">{r.customerName}</span>
                      <span className="block text-xs text-neutral-400">{prettyPhone(r.customerPhone)}</span>
                    </td>
                    <td className="px-4 py-3 text-neutral-700">
                      <b>{rewardBoth(r.rewardType, r.rewardValue)}</b>
                      <span className="block text-xs text-neutral-400">
                        {r.isSurprise ? "🎁 Sorpresa · " : ""}
                        {r.programName}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={"rounded-full px-2.5 py-0.5 text-xs font-semibold " + STATE_STYLES[r.state]}>
                        {LOYALTY_REWARD_STATE_LABELS[r.state]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-neutral-500">{fmtDay(r.issuedAt)}</td>
                    <td className="px-4 py-3 text-neutral-500">{fmtDay(r.expiresAt)}</td>
                    <td className="px-4 py-3 text-neutral-500">
                      {r.state === "USED" ? (
                        <>
                          {r.usedOrderNumber != null && `Pedido #${r.usedOrderNumber}`}
                          {r.discountAmount != null && (
                            <span className="block text-xs">
                              descontó {formatCurrency(r.discountAmount)}
                              {r.saleAmount != null && ` · vendió ${formatCurrency(r.saleAmount)}`}
                            </span>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-sm text-neutral-500">
            <span>
              {data.total} beneficio{data.total === 1 ? "" : "s"} · página {data.page} de {pages}
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded-lg border border-neutral-300 px-3 py-1.5 font-medium transition hover:bg-neutral-50 disabled:opacity-40"
              >
                Anterior
              </button>
              <button
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                disabled={page >= pages}
                className="rounded-lg border border-neutral-300 px-3 py-1.5 font-medium transition hover:bg-neutral-50 disabled:opacity-40"
              >
                Siguiente
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
