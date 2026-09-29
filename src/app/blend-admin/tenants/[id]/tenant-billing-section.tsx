"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import BlendInvoicesTable from "@/components/BlendInvoicesTable";
import BillingStateBadge from "@/components/BillingStateBadge";
import BillingTierEditor, {
  type TierDraft,
  draftToTiers,
  tiersToDraft,
} from "@/components/BillingTierEditor";
import {
  type InvoiceDTO,
  type TierDTO,
  billingState,
  planRangeLabel,
} from "@/lib/billing-shared";

// Facturación de un local en su ficha de /blend-admin (Fase 33): desde
// cuándo se le cobra, escala propia (opcional), lo que va del mes y sus
// facturas.

interface TenantBilling {
  billingStartsAt: string | null;
  customTiers: TierDTO[] | null;
  generalTiers: TierDTO[];
  current: { orderCount: number; planName: string; total: number } | null;
  invoices: InvoiceDTO[];
}

type Mode = "off" | "trial" | "active";

function toDateInput(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

function todayInput(): string {
  return toDateInput(new Date().toISOString());
}

// Suma días a un "YYYY-MM-DD" (sin pasar por zona horaria).
function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export default function TenantBillingSection({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<TenantBilling | null>(null);
  const [paymentInfo, setPaymentInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<Mode>("off");
  // "trial": último día gratis (inclusive); "active": primer día que se cobra.
  const [trialUntil, setTrialUntil] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function load() {
    apiFetch<TenantBilling>(`/api/blend-admin/tenants/${tenantId}/billing`)
      .then((d) => {
        setData(d);
        const state = billingState(d.billingStartsAt);
        setMode(state.kind);
        setTrialUntil(state.kind === "trial" ? toDateInput(state.until) : "");
        setStartsAt(state.kind === "active" ? toDateInput(state.since) : "");
        setUseCustom(!!d.customTiers);
        setTiers(tiersToDraft(d.customTiers ?? d.generalTiers));
      })
      .catch((err: ApiError) => setError(err.message));
  }

  useEffect(() => {
    load();
    apiFetch<{ paymentInfo: string | null }>("/api/blend-admin/billing")
      .then((c) => setPaymentInfo(c.paymentInfo))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveMsg(null);
    try {
      await apiFetch(`/api/blend-admin/tenants/${tenantId}/billing`, {
        method: "PUT",
        body: JSON.stringify({
          // La prueba termina el día elegido: se cobra desde el día siguiente.
          billingStartsAt:
            mode === "off" ? null : mode === "trial" ? addDays(trialUntil, 1) : startsAt,
          customTiers: useCustom ? draftToTiers(tiers) : null,
        }),
      });
      setSaveMsg({ ok: true, text: "Guardado." });
      load();
    } catch (err) {
      setSaveMsg({ ok: false, text: (err as ApiError).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      id="facturacion"
      className="scroll-mt-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h3 className="text-lg font-bold text-navy-900">Facturación</h3>
        {data && <BillingStateBadge billingStartsAt={data.billingStartsAt} />}
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {!data ? (
        <p className="text-sm text-neutral-500">Cargando...</p>
      ) : (
        <div className="flex flex-col gap-6">
          {data.current && (
            <div className="rounded-xl bg-neutral-50 px-4 py-3 text-sm">
              <span className="text-neutral-500">Este mes, a hoy: </span>
              <span className="font-semibold text-neutral-900">
                {formatCurrency(data.current.total)}
              </span>
              <span className="text-neutral-400">
                {" "}
                ({data.current.orderCount} pedidos · plan {data.current.planName})
              </span>
            </div>
          )}

          <form onSubmit={save} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-neutral-700">Estado</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["off", "Sin facturación"],
                    ["trial", "Prueba gratuita"],
                    ["active", "Facturando"],
                  ] as [Mode, string][]
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setMode(m);
                      if (m === "trial" && !trialUntil) setTrialUntil(addDays(todayInput(), 30));
                      if (m === "active" && !startsAt) setStartsAt(todayInput());
                    }}
                    className={
                      "rounded-lg border px-3 py-1.5 text-sm font-medium transition " +
                      (mode === m
                        ? "border-navy-800 bg-navy-800 text-white"
                        : "border-neutral-300 text-neutral-600 hover:bg-neutral-50")
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              {mode === "off" && (
                <p className="text-xs text-neutral-400">
                  No se le genera ninguna factura. Si ya tenía facturas, se conservan.
                </p>
              )}

              {mode === "trial" && (
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-neutral-600">Gratis hasta el</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      value={trialUntil}
                      onChange={(e) => setTrialUntil(e.target.value)}
                      className="w-44 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
                    />
                    {[15, 30, 60].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setTrialUntil(addDays(todayInput(), d))}
                        className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-50"
                      >
                        {d} días
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-neutral-400">
                    Hasta ese día no se le cobra nada. Desde el día siguiente
                    empieza a facturarse solo, sin que tengas que hacer nada.
                  </p>
                </div>
              )}

              {mode === "active" && (
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-neutral-600">Cobrar desde el</label>
                  <input
                    type="date"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    className="w-44 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
                  />
                  <p className="text-xs text-neutral-400">
                    Cuentan los pedidos desde esa fecha. La factura de cada mes
                    sale el día 1 del mes siguiente.
                  </p>
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-sm font-medium text-neutral-700">
              <input
                type="checkbox"
                checked={useCustom}
                onChange={(e) => {
                  setUseCustom(e.target.checked);
                  if (e.target.checked) setTiers(tiersToDraft(data.generalTiers));
                }}
              />
              Planes propios para este local
            </label>
            {useCustom ? (
              <div className="max-w-md">
                <BillingTierEditor value={tiers} onChange={setTiers} />
              </div>
            ) : data.generalTiers.length > 0 ? (
              <ul className="text-xs text-neutral-500">
                {data.generalTiers.map((t, i) => (
                  <li key={i}>
                    {t.name} · {planRangeLabel(data.generalTiers, i)}: {formatCurrency(t.price)}/mes
                  </li>
                ))}
                <li className="text-neutral-400">(escala general)</li>
              </ul>
            ) : (
              <p className="text-xs text-amber-700">
                Todavía no hay planes cargados (Facturación → Planes).
              </p>
            )}

            {saveMsg && (
              <p className={"text-sm " + (saveMsg.ok ? "text-green-700" : "text-red-600")}>
                {saveMsg.text}
              </p>
            )}
            <button
              type="submit"
              disabled={
                saving ||
                (mode === "trial" && !trialUntil) ||
                (mode === "active" && !startsAt)
              }
              className="w-fit rounded-lg bg-navy-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-900 disabled:opacity-60"
            >
              {saving ? "Guardando..." : "Guardar facturación"}
            </button>
          </form>

          <div>
            <h4 className="mb-2 text-sm font-semibold text-neutral-700">Facturas</h4>
            <BlendInvoicesTable
              invoices={data.invoices}
              paymentInfo={paymentInfo}
              onChange={(u) =>
                setData((d) => d && { ...d, invoices: d.invoices.map((i) => (i.id === u.id ? u : i)) })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
