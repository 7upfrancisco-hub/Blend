"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import { fmtDay, periodLabel } from "@/lib/billing-shared";
import {
  type TenantIntegrationDTO,
  INTEGRATION_STATUS_LABELS,
  billingFromLabel,
  trialUntilLabel,
} from "@/lib/integrations-shared";

// Integraciones pagas de un local en su ficha de /blend-admin (Fase 34):
// confirmar lo que pidió, activarla directo, ponerle prueba gratuita o precio
// propio y darla de baja. Se cobra como una línea de la factura mensual.

interface TenantIntegrations {
  billingActive: boolean;
  items: TenantIntegrationDTO[];
}

// Meses como "YYYY-MM", en horario de Argentina.
function monthOf(iso: string): string {
  return new Date(iso)
    .toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
    .slice(0, 7);
}

function addMonthsYM(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Desde el mes pasado (por si se activa y se quiere cobrar el mes en curso o
// uno ya empezado) hasta un año adelante. Si el valor actual cae afuera (una
// integración que arrancó a cobrarse hace meses), se agrega para que el
// selector muestre lo que de verdad está guardado.
function monthOptions(current: string): string[] {
  const now = monthOf(new Date().toISOString());
  const options = Array.from({ length: 14 }, (_, i) => addMonthsYM(now, i - 1));
  return options.includes(current) ? options : [current, ...options].sort();
}

const STATUS_STYLES: Record<string, string> = {
  NONE: "bg-neutral-200 text-neutral-600",
  REQUESTED: "bg-amber-100 text-amber-700",
  ACTIVE: "bg-green-100 text-green-700",
  INACTIVE: "bg-neutral-200 text-neutral-600",
};

export default function TenantIntegrationsSection({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<TenantIntegrations | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load() {
    apiFetch<TenantIntegrations>(`/api/blend-admin/tenants/${tenantId}/integrations`)
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }

  useEffect(load, [tenantId]);

  return (
    <div
      id="integraciones"
      className="scroll-mt-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
    >
      <h3 className="mb-4 text-lg font-bold text-navy-900">Integraciones</h3>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {!data ? (
        !error && <p className="text-sm text-neutral-500">Cargando...</p>
      ) : (
        <div className="flex flex-col gap-4">
          {!data.billingActive && (
            <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
              Este local no tiene facturación activa (ver arriba): sus integraciones no se
              facturan hasta que la tenga.
            </p>
          )}
          {data.items.map((item) => (
            <IntegrationRow key={item.key} tenantId={tenantId} item={item} onChange={load} />
          ))}
        </div>
      )}
    </div>
  );
}

function IntegrationRow({
  tenantId,
  item,
  onChange,
}: {
  tenantId: string;
  item: TenantIntegrationDTO;
  onChange: () => void;
}) {
  const active = item.status === "ACTIVE";
  const thisMonth = monthOf(new Date().toISOString());

  // "charge" = se cobra desde un mes; "free" = no se cobra nunca.
  const [charge, setCharge] = useState<"charge" | "free">(
    active && !item.billingStartsAt ? "free" : "charge"
  );
  const [from, setFrom] = useState(
    item.billingStartsAt ? monthOf(item.billingStartsAt) : addMonthsYM(thisMonth, 1)
  );
  const [override, setOverride] = useState(
    item.priceOverride != null ? String(item.priceOverride) : ""
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`/api/blend-admin/tenants/${tenantId}/integrations/${item.key}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setMsg({ ok: true, text: "Listo." });
      onChange();
    } catch (err) {
      setMsg({ ok: false, text: (err as ApiError).message });
    } finally {
      setBusy(false);
    }
  }

  function activate() {
    const overrideNum = override.trim() === "" ? null : Number(override.replace(",", "."));
    if (overrideNum !== null && !(overrideNum >= 0)) {
      setMsg({ ok: false, text: "El precio propio no es válido." });
      return;
    }
    send({
      action: "activate",
      billingStartsAt: charge === "free" ? null : `${from}-01`,
      priceOverride: overrideNum,
    });
  }

  const inTrial = active && !!item.billingStartsAt && new Date(item.billingStartsAt) > new Date();

  return (
    <div className="rounded-xl border border-neutral-200 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h4 className="font-semibold text-neutral-900">{item.name}</h4>
        <span
          className={
            "rounded-full px-2.5 py-0.5 text-xs font-semibold " + STATUS_STYLES[item.status]
          }
        >
          {INTEGRATION_STATUS_LABELS[item.status]}
          {inTrial ? " · en prueba" : ""}
        </span>
        {!item.visible && <span className="text-xs text-neutral-400">(oculta del catálogo)</span>}
        <span className="ml-auto text-sm text-neutral-500">
          {item.price > 0 ? `${formatCurrency(item.price)}/mes` : "Sin costo"}
          {item.priceOverride != null && " (precio propio)"}
        </span>
      </div>

      {item.status === "REQUESTED" && item.requestedAt && (
        <p className="mb-3 text-sm text-amber-800">
          El local la pidió el {fmtDay(item.requestedAt)}. Confirmala con las condiciones de
          cobro que quieras o rechazala.
        </p>
      )}
      {active && item.activeFrom && (
        <p className="mb-3 text-sm text-neutral-500">
          Activa desde el {fmtDay(item.activeFrom)}.{" "}
          {!item.billingStartsAt
            ? "No se le cobra."
            : inTrial
              ? `Gratis hasta fin de ${trialUntilLabel(item.billingStartsAt)}; se cobra desde ${billingFromLabel(item.billingStartsAt)}.`
              : `Se le cobra desde ${billingFromLabel(item.billingStartsAt)}.`}
        </p>
      )}
      {item.status === "INACTIVE" && item.activeUntil && (
        <p className="mb-3 text-sm text-neutral-500">
          Dada de baja el {fmtDay(item.activeUntil)}. El mes de la baja se cobra completo.
        </p>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-neutral-700">Cobro</label>
            <select
              value={charge === "free" ? "free" : "charge"}
              onChange={(e) => setCharge(e.target.value as "charge" | "free")}
              className="w-44 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
            >
              <option value="charge">Se cobra desde…</option>
              <option value="free">No se cobra</option>
            </select>
          </div>
          {charge === "charge" && (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-neutral-700">Primer mes que se cobra</label>
              <select
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="w-48 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
              >
                {monthOptions(from).map((m) => (
                  <option key={m} value={m}>
                    {periodLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-neutral-700">Precio propio ($/mes)</label>
            <input
              value={override}
              onChange={(e) => setOverride(e.target.value)}
              inputMode="decimal"
              placeholder={`Catálogo: ${item.catalogPrice}`}
              className="w-44 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
            />
          </div>
        </div>
        {charge === "charge" && (
          <p className="text-xs text-neutral-400">
            Se cobra por mes completo. Los meses anteriores a {periodLabel(from)} son prueba
            gratuita. Si se da de baja a mitad de mes, ese mes se cobra entero.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={activate}
            disabled={busy}
            className="rounded-lg bg-navy-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-900 disabled:opacity-60"
          >
            {busy
              ? "Guardando..."
              : active
                ? "Guardar condiciones"
                : item.status === "REQUESTED"
                  ? "Confirmar y activar"
                  : "Activar"}
          </button>
          {(active || item.status === "REQUESTED") && (
            <button
              onClick={() => {
                const text = active
                  ? "¿Dar de baja esta integración? El mes en curso se le cobra completo."
                  : "¿Rechazar el pedido? El local recibe un aviso.";
                if (confirm(text)) send({ action: "deactivate" });
              }}
              disabled={busy}
              className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
            >
              {active ? "Dar de baja" : "Rechazar"}
            </button>
          )}
          {msg && (
            <span className={"text-sm " + (msg.ok ? "text-green-700" : "text-red-600")}>
              {msg.text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
