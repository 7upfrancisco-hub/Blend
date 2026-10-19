"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import {
  ORDER_STATUS_LABELS,
  PAYMENT_PROVIDER_LABELS,
  PAYMENT_STATUS_LABELS,
  formatCurrency,
  type OrderDTO,
} from "@/types";

// "Finalizados de la jornada": vista de atención para la cocina. Sirve para encontrar un pedido
// ya entregado o cancelado (un reclamo, un cliente que vuelve a preguntar). Búsqueda individual
// y nada más: SIN sumas, sin exportaciones y sin días anteriores — el servidor ya limita la
// lista a la jornada en curso para la cocina.
export default function FinishedModal({ onClose }: { onClose: () => void }) {
  const [orders, setOrders] = useState<OrderDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    apiFetch<OrderDTO[]>("/api/orders?status=DELIVERED,CANCELLED")
      .then((rows) => setOrders([...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt))))
      .catch((err: ApiError) => setError(err.message));
  }, []);

  const shown = useMemo(() => {
    if (!orders) return null;
    const term = q.trim().toLowerCase().replace(/^#/, "");
    if (!term) return orders;
    return orders.filter((o) =>
      [
        String(o.number),
        o.customerFirstName,
        o.customerLastName,
        o.customerPhone,
        ...o.items.map((i) => i.productName),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }, [orders, q]);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-neutral-200 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-neutral-900">Finalizados de la jornada</h3>
              <p className="text-sm text-neutral-500">Pedidos entregados o cancelados desde que empezó la jornada.</p>
            </div>
            <button onClick={onClose} aria-label="Cerrar" className="text-2xl leading-none text-neutral-400 hover:text-neutral-700">
              ×
            </button>
          </div>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por número, nombre, teléfono o producto"
            className="mt-3 w-full rounded-lg border border-neutral-300 px-4 py-2 text-sm focus:border-brand-500 focus:outline-none"
          />
        </div>

        <div className="overflow-y-auto p-5">
          {error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : shown === null ? (
            <p className="text-neutral-500">Cargando...</p>
          ) : shown.length === 0 ? (
            <p className="text-neutral-500">{q ? "No hay pedidos que coincidan." : "Todavía no hay pedidos finalizados en esta jornada."}</p>
          ) : (
            <ul className="space-y-3">
              {shown.map((o) => (
                <li key={o.id} className="rounded-xl border border-neutral-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-neutral-900">
                      <span className="text-neutral-400">#{o.number}</span> {o.customerFirstName} {o.customerLastName}
                    </p>
                    <span
                      className={
                        "rounded-full px-2 py-0.5 text-xs font-medium " +
                        (o.status === "CANCELLED" ? "bg-red-50 text-red-700" : "bg-green-50 text-green-700")
                      }
                    >
                      {ORDER_STATUS_LABELS[o.status]}
                    </span>
                  </div>
                  <p className="text-sm text-neutral-500">
                    {new Date(o.createdAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} ·{" "}
                    {o.orderType === "DELIVERY" ? `Envío${o.deliveryAddress ? ` · ${o.deliveryAddress}` : ""}` : "Retiro"}
                    {o.customerPhone ? ` · ${o.customerPhone}` : ""}
                  </p>
                  <ul className="mt-2 text-sm text-neutral-700">
                    {o.items.map((i) => (
                      <li key={i.id}>
                        {i.quantity}× {i.productName}
                        {i.options.length > 0 && <span className="text-neutral-400"> ({i.options.map((x) => x.name).join(", ")})</span>}
                      </li>
                    ))}
                  </ul>
                  {o.notes && <p className="mt-1 text-sm italic text-neutral-500">{o.notes}</p>}
                  <p className="mt-2 text-sm text-neutral-600">
                    {formatCurrency(o.total)}
                    {o.payment &&
                      ` · ${PAYMENT_PROVIDER_LABELS[o.payment.provider]} · ${PAYMENT_STATUS_LABELS[o.payment.status]}`}
                  </p>
                  {o.status === "CANCELLED" && o.cancelReason && (
                    <p className="mt-1 text-sm text-red-700">Motivo: {o.cancelReason}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
