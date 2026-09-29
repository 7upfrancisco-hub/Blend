"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import BlendInvoicesTable from "@/components/BlendInvoicesTable";
import BillingTierEditor, {
  type TierDraft,
  draftToTiers,
  tiersToDraft,
} from "@/components/BillingTierEditor";
import { type InvoiceDTO, type TierDTO, tierRangeLabel } from "@/lib/billing-shared";

// Facturación de un local en su ficha de /blend-admin (Fase 33): desde
// cuándo se le cobra, escala propia (opcional), lo que va del mes y sus
// facturas.

interface TenantBilling {
  billingStartsAt: string | null;
  customTiers: TierDTO[] | null;
  generalTiers: TierDTO[];
  current: { orderCount: number; pricePerOrder: number; total: number } | null;
  invoices: InvoiceDTO[];
}

function toDateInput(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

export default function TenantBillingSection({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<TenantBilling | null>(null);
  const [paymentInfo, setPaymentInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function load() {
    apiFetch<TenantBilling>(`/api/blend-admin/tenants/${tenantId}/billing`)
      .then((d) => {
        setData(d);
        setEnabled(!!d.billingStartsAt);
        setStartsAt(d.billingStartsAt ? toDateInput(d.billingStartsAt) : "");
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
          billingStartsAt: enabled ? startsAt : null,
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
    <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
      <h3 className="mb-4 text-lg font-bold text-navy-900">Facturación</h3>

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
                ({data.current.orderCount} pedidos × {formatCurrency(data.current.pricePerOrder)})
              </span>
            </div>
          )}

          <form onSubmit={save} className="flex flex-col gap-4">
            <label className="flex items-center gap-2 text-sm font-medium text-neutral-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => {
                  setEnabled(e.target.checked);
                  if (e.target.checked && !startsAt) {
                    setStartsAt(
                      new Date().toLocaleDateString("en-CA", {
                        timeZone: "America/Argentina/Buenos_Aires",
                      })
                    );
                  }
                }}
              />
              Facturarle a este local
            </label>
            {enabled && (
              <div className="flex flex-col gap-1">
                <label className="text-sm text-neutral-600">Cobrar pedidos desde</label>
                <input
                  type="date"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="w-44 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
                />
                <p className="text-xs text-neutral-400">
                  Los pedidos anteriores a esta fecha no se cobran (período de prueba).
                </p>
              </div>
            )}

            <label className="flex items-center gap-2 text-sm font-medium text-neutral-700">
              <input
                type="checkbox"
                checked={useCustom}
                onChange={(e) => {
                  setUseCustom(e.target.checked);
                  if (e.target.checked) setTiers(tiersToDraft(data.generalTiers));
                }}
              />
              Escala propia para este local
            </label>
            {useCustom ? (
              <div className="max-w-md">
                <BillingTierEditor value={tiers} onChange={setTiers} />
              </div>
            ) : data.generalTiers.length > 0 ? (
              <ul className="text-xs text-neutral-500">
                {data.generalTiers.map((t, i) => (
                  <li key={i}>
                    {tierRangeLabel(data.generalTiers, i)}: {formatCurrency(t.pricePerOrder)} c/u
                  </li>
                ))}
                <li className="text-neutral-400">(escala general)</li>
              </ul>
            ) : (
              <p className="text-xs text-amber-700">
                Todavía no hay escala general cargada (Facturación → Escala general).
              </p>
            )}

            {saveMsg && (
              <p className={"text-sm " + (saveMsg.ok ? "text-green-700" : "text-red-600")}>
                {saveMsg.text}
              </p>
            )}
            <button
              type="submit"
              disabled={saving || (enabled && !startsAt)}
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
