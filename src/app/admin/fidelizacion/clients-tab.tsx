"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { fmtDay } from "@/lib/billing-shared";
import { formatCurrency } from "@/types";
import type { CustomerLoyaltyDTO } from "@/lib/loyalty-shared";
import {
  LOYALTY_REWARD_STATE_LABELS,
  goalLabel,
  rewardBoth,
  rewardConditionsText,
} from "@/lib/loyalty-shared";
import {
  type LoyaltyClientRowDTO,
  LOYALTY_TRANSACTION_LABELS,
  prettyPhone,
} from "@/lib/loyalty-panel-shared";

// Clientes en fidelización (spec V1, punto 2): quién participa, cuánto compró y
// cómo viene su avance. Al abrir uno se ve su email, sus beneficios y sus
// movimientos.

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export default function ClientsTab() {
  const [rows, setRows] = useState<LoyaltyClientRowDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      apiFetch<LoyaltyClientRowDTO[]>(`/api/admin/loyalty/clients?search=${encodeURIComponent(search)}`)
        .then((r) => {
          setRows(r);
          setError(null);
        })
        .catch((err: ApiError) => setError(err.message));
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  return (
    <div className="flex flex-col gap-4">
      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Buscar por nombre o teléfono..."
        className="w-full max-w-sm rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
      />
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {!rows ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
          {search
            ? "No hay clientes que coincidan con la búsqueda."
            : "Todavía no hay clientes en fidelización. Aparecen acá cuando un pedido suyo se entrega con un programa activo."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-neutral-50 text-neutral-500">
              <tr>
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Pedidos</th>
                <th className="px-4 py-3 font-medium">Gasto</th>
                <th className="px-4 py-3 font-medium">Ticket prom.</th>
                <th className="px-4 py-3 font-medium">Última compra</th>
                <th className="px-4 py-3 font-medium">Avance</th>
                <th className="px-4 py-3 font-medium">Beneficios</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.map((c) => (
                <Fragment key={c.id}>
                  <tr
                    onClick={() => setOpenId(openId === c.id ? null : c.id)}
                    className="cursor-pointer hover:bg-neutral-50"
                  >
                    <td className="px-4 py-3">
                      <span className="font-medium text-neutral-900">{c.name}</span>
                      <span className="block text-xs text-neutral-400">{prettyPhone(c.phone)}</span>
                    </td>
                    <td className="px-4 py-3 text-neutral-700">{c.orders}</td>
                    <td className="px-4 py-3 text-neutral-700">{formatCurrency(c.spent)}</td>
                    <td className="px-4 py-3 text-neutral-700">{c.orders > 0 ? formatCurrency(c.avgTicket) : "—"}</td>
                    <td className="px-4 py-3 text-neutral-500">{c.lastOrderAt ? fmtDay(c.lastOrderAt) : "—"}</td>
                    <td className="px-4 py-3 text-neutral-700">
                      {c.progress.length === 0
                        ? "—"
                        : c.progress.map((p, i) => (
                            <span key={i} className="block text-xs">
                              {p.programName}:{" "}
                              {p.completed
                                ? "completo"
                                : p.type === "PURCHASES"
                                  ? `${Math.floor(p.value)}/${p.goal}`
                                  : `${formatCurrency(p.value)}/${formatCurrency(p.goal)}`}
                            </span>
                          ))}
                    </td>
                    <td className="px-4 py-3">
                      {c.availableRewards > 0 ? (
                        <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">
                          {c.availableRewards} disponible{c.availableRewards === 1 ? "" : "s"}
                        </span>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                  </tr>
                  {openId === c.id && (
                    <tr>
                      <td colSpan={7} className="bg-neutral-50 p-0">
                        <ClientDetail customerId={c.id} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Ficha de un cliente: email, avance, beneficios (con "Anular") y movimientos.
export function ClientDetail({ customerId }: { customerId: string }) {
  const [data, setData] = useState<CustomerLoyaltyDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiFetch<CustomerLoyaltyDTO>(`/api/admin/loyalty/customers/${customerId}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err: ApiError) => setError(err.message));
  }, [customerId]);
  useEffect(load, [load]);

  async function saveEmail() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/loyalty/customers/${customerId}`, {
        method: "PATCH",
        body: JSON.stringify({ email: emailDraft.trim() }),
      });
      setEditingEmail(false);
      load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancelReward(rewardId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/loyalty/rewards/${rewardId}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setCancelId(null);
      setReason("");
      load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <p className="px-4 py-3 text-sm text-neutral-500">{error ?? "Cargando..."}</p>;

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-wide text-neutral-400">Email del cliente</span>
        {editingEmail ? (
          <>
            <input
              value={emailDraft}
              onChange={(e) => setEmailDraft(e.target.value)}
              type="email"
              autoCapitalize="none"
              className="rounded-lg border border-neutral-300 bg-white px-3 py-1 text-sm"
            />
            <button
              onClick={saveEmail}
              disabled={busy || !emailDraft.trim()}
              className="text-xs font-semibold text-navy-700 hover:underline disabled:opacity-50"
            >
              Guardar
            </button>
            <button
              onClick={() => setEditingEmail(false)}
              className="text-xs font-semibold text-neutral-500 hover:underline"
            >
              Cancelar
            </button>
          </>
        ) : (
          <>
            <span className="rounded-lg bg-white px-3 py-1 text-sm font-semibold text-navy-900 shadow-sm">
              {data.email ?? "Sin email todavía"}
            </span>
            <button
              onClick={() => {
                setEmailDraft(data.email ?? "");
                setEditingEmail(true);
              }}
              className="text-xs font-semibold text-navy-700 hover:underline"
            >
              {data.email ? "Cambiar" : "Cargar"}
            </button>
          </>
        )}
        <span className="text-xs text-neutral-400">
          Con su teléfono le deja ver sus beneficios en la carta. Si cambió de mail, corregilo acá.
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="mb-2 text-sm font-semibold text-neutral-700">Avance</h4>
          {data.progress.length === 0 ? (
            <p className="text-sm text-neutral-400">Sin avance todavía.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {data.progress.map((p) => (
                <li key={p.programId} className="text-neutral-700">
                  <span className="font-medium">{p.programName}</span>:{" "}
                  {p.completed
                    ? "completó el programa"
                    : p.type === "PURCHASES"
                      ? `${Math.floor(p.value)} de ${goalLabel(p.type, p.goal)}`
                      : `${formatCurrency(p.value)} de ${formatCurrency(p.goal)}`}
                  <span className="text-neutral-400"> · ciclo {p.cycle}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <h4 className="mb-2 text-sm font-semibold text-neutral-700">Beneficios</h4>
          {data.rewards.length === 0 ? (
            <p className="text-sm text-neutral-400">Todavía no ganó ninguno.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.rewards.map((r) => (
                <li key={r.id} className="rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <b>{rewardBoth(r.rewardType, r.rewardValue)}</b>{" "}
                      <span className="text-neutral-500">
                        · {r.surpriseId ? "🎁 " : ""}
                        {r.programName}
                      </span>
                    </span>
                    <span className="text-xs text-neutral-500">
                      {LOYALTY_REWARD_STATE_LABELS[r.state]}
                      {r.state === "AVAILABLE" && ` · vence ${fmtDay(r.expiresAt)}`}
                      {r.state === "USED" && r.discountAmount != null && ` · −${formatCurrency(r.discountAmount)}`}
                    </span>
                  </div>
                  {r.state === "AVAILABLE" && rewardConditionsText(r) && (
                    <p className="text-xs text-neutral-400">{rewardConditionsText(r)}</p>
                  )}
                  {r.state === "CANCELLED" && r.cancelReason && (
                    <p className="text-xs text-neutral-400">{r.cancelReason}</p>
                  )}
                  {r.state === "AVAILABLE" &&
                    (cancelId === r.id ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          maxLength={150}
                          placeholder="Motivo de la anulación"
                          className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-2 py-1 text-xs focus:border-navy-500 focus:outline-none"
                        />
                        <button
                          onClick={() => cancelReward(r.id)}
                          disabled={busy || reason.trim().length < 3}
                          className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50"
                        >
                          Anular
                        </button>
                        <button onClick={() => setCancelId(null)} className="text-xs text-neutral-500 hover:underline">
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => {
                          setCancelId(r.id);
                          setReason("");
                        }}
                        className="mt-1 text-xs font-semibold text-neutral-500 hover:text-red-600 hover:underline"
                      >
                        Anular beneficio
                      </button>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {data.history && data.history.length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold text-neutral-700">Movimientos</h4>
          <ul className="divide-y divide-neutral-200 text-sm">
            {data.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                <span className="text-neutral-700">
                  {LOYALTY_TRANSACTION_LABELS[h.type]}
                  {h.programName && <span className="text-neutral-400"> · {h.programName}</span>}
                  {h.orderNumber != null && <span className="text-neutral-400"> · pedido #{h.orderNumber}</span>}
                  {h.note && <span className="text-neutral-400"> · {h.note}</span>}
                </span>
                <span className="text-xs text-neutral-400">{fmtDateTime(h.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
