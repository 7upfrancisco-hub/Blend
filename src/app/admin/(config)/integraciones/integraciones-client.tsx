"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import { fmtDay } from "@/lib/billing-shared";
import {
  type MyIntegrationDTO,
  type MyIntegrationsDTO,
  billingFromLabel,
  trialUntilLabel,
} from "@/lib/integrations-shared";

// Integraciones pagas (Fase 34): funciones extra que Blend le suma al local y
// cobra en la factura mensual. El local las pide; Blend las confirma.
// Funciones que Blend activa por local pero que viven dentro de otra (Sorpresas, dentro de
// Fidelización): no son una integración aparte para el local, así que no se listan acá.
const INSIDE_ANOTHER = ["surprise"];

export default function IntegracionesClient() {
  const [data, setData] = useState<MyIntegrationsDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then((d) => setData({ ...d, items: d.items.filter((i) => !INSIDE_ANOTHER.includes(i.key)) }))
      .catch((err: ApiError) => setError(err.message));
  }

  useEffect(load, []);

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Integraciones</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Funciones extra para tu local. Se suman como una línea a tu factura mensual de
        Blend, aparte del abono de tu plan.
      </p>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {!data ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : data.items.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500 shadow-sm">
          Por ahora no hay integraciones disponibles.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {!data.billingActive && (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800">
              Todavía no tenés facturación activa con Blend. Antes de activar una
              integración, coordiná con Blend cómo se va a cobrar.
            </p>
          )}
          {data.items.map((item) => (
            <IntegrationCard key={item.key} item={item} onChange={load} />
          ))}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ item }: { item: MyIntegrationDTO }) {
  if (item.status === "ACTIVE") {
    return (
      <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">
        {item.inTrial ? "Activa · en prueba" : "Activa"}
      </span>
    );
  }
  if (item.status === "REQUESTED") {
    return (
      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
        Pedida
      </span>
    );
  }
  return null;
}

function IntegrationCard({
  item,
  onChange,
}: {
  item: MyIntegrationDTO;
  onChange: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: "request" | "deactivate") {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/integrations/${item.key}`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      setConfirming(false);
      onChange();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  const price = item.price > 0 ? `${formatCurrency(item.price)}/mes` : "Sin costo";

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold text-navy-900">{item.name}</h3>
            <StatusBadge item={item} />
          </div>
          {item.description && (
            <p className="mt-1 max-w-2xl text-sm text-neutral-600">{item.description}</p>
          )}
          <p className="mt-2 text-sm font-semibold text-neutral-800">{price}</p>
        </div>

        {!confirming && (item.status === "NONE" || item.status === "INACTIVE") && (
          <button
            onClick={() => setConfirming(true)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Pedir activación
          </button>
        )}
        {!confirming && item.status === "ACTIVE" && (
          <div className="flex flex-wrap items-center gap-2">
            {item.key === "loyalty" && (
              <Link
                href="/admin/fidelizacion"
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                Abrir Fidelización
              </Link>
            )}
            {item.key === "intelligence" && (
              <Link
                href="/admin/inteligencia"
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                Abrir Blend Intelligence
              </Link>
            )}
            {item.key === "marketing" && (
              <Link
                href="/admin/marketing"
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                Abrir Blend Marketing
              </Link>
            )}
            {item.key === "club" && (
              <Link
                href="/admin/club"
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                Abrir Club
              </Link>
            )}
            {item.key === "arca" && (
              <Link
                href="/admin/factura-electronica"
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                Abrir Factura electrónica
              </Link>
            )}
            <button
              onClick={() => setConfirming(true)}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-neutral-50"
            >
              Dar de baja
            </button>
          </div>
        )}
      </div>

      {item.status === "REQUESTED" && (
        <p className="mt-3 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          Pediste esta integración
          {item.requestedAt ? ` el ${fmtDay(item.requestedAt)}` : ""}. Blend la revisa y te
          avisa por la campanita cuando esté activa.
        </p>
      )}

      {item.status === "ACTIVE" && (
        <p
          className={
            "mt-3 rounded-lg px-4 py-2.5 text-sm " +
            (item.inTrial ? "bg-sky-50 text-sky-800" : "bg-neutral-50 text-neutral-600")
          }
        >
          {!item.billingStartsAt
            ? "Sin costo para tu local."
            : item.inTrial
              ? `Prueba gratuita hasta fin de ${trialUntilLabel(item.billingStartsAt)}. Se empieza a cobrar en ${billingFromLabel(item.billingStartsAt)}.`
              : `Se cobra en tu factura mensual desde ${billingFromLabel(item.billingStartsAt)}.`}
        </p>
      )}

      {confirming && (
        <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
          {item.status === "ACTIVE" ? (
            <p className="text-sm text-neutral-700">
              Si la das de baja, deja de funcionar en tu local. Ese mes se te cobra
              completo igual
              {item.price > 0 ? ` (${formatCurrency(item.price)})` : ""}, y tus datos se
              conservan por si la volvés a activar.
            </p>
          ) : (
            <p className="text-sm text-neutral-700">
              Le avisamos a Blend para que la active. Cuando esté lista se suma a tu
              factura mensual
              {item.price > 0 ? ` (${formatCurrency(item.price)}/mes)` : ""}. El mes entero
              se cobra aunque la actives a mitad de mes, salvo que Blend te ofrezca una
              prueba gratuita.
            </p>
          )}
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => send(item.status === "ACTIVE" ? "deactivate" : "request")}
              disabled={busy}
              className={
                "rounded-lg px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-60 " +
                (item.status === "ACTIVE"
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-brand-600 hover:bg-brand-700")
              }
            >
              {busy
                ? "Enviando..."
                : item.status === "ACTIVE"
                  ? "Sí, dar de baja"
                  : "Confirmar pedido"}
            </button>
            <button
              onClick={() => {
                setConfirming(false);
                setError(null);
              }}
              disabled={busy}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-white disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {!confirming && error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}
