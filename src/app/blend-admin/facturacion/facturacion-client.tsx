"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import BlendAdminHeader from "@/components/BlendAdminHeader";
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
  isOverdue,
  periodLabel,
} from "@/lib/billing-shared";

// Facturación de Blend a los locales (Fase 33): planes (escala general),
// datos de cobro, lo que va del mes por local y todas las facturas.

interface BillingConfig {
  tiers: TierDTO[];
  dueDays: number;
  paymentInfo: string | null;
}

interface CurrentRow {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  billingStartsAt: string | null;
  orderCount: number | null;
  planName: string | null;
  total: number | null;
}

interface InvoicesResponse {
  currentPeriod: string;
  invoices: InvoiceDTO[];
  current: CurrentRow[];
  summary: {
    pendingTotal: number;
    pendingCount: number;
    lastPeriod: string;
    lastPeriodTotal: number;
    currentEstimate: number;
  };
}

type Filter = "ALL" | "PENDING" | "OVERDUE" | "PAID";

function KpiCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-neutral-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-navy-900">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-neutral-400">{hint}</p>}
    </div>
  );
}

export default function FacturacionClient() {
  const [config, setConfig] = useState<BillingConfig | null>(null);
  const [data, setData] = useState<InvoicesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");

  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [dueDays, setDueDays] = useState("10");
  const [paymentInfo, setPaymentInfo] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function loadInvoices() {
    apiFetch<InvoicesResponse>("/api/blend-admin/billing/invoices")
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }

  useEffect(() => {
    apiFetch<BillingConfig>("/api/blend-admin/billing")
      .then((c) => {
        setConfig(c);
        setTiers(tiersToDraft(c.tiers));
        setDueDays(String(c.dueDays));
        setPaymentInfo(c.paymentInfo ?? "");
      })
      .catch((err: ApiError) => setError(err.message));
    loadInvoices();
  }, []);

  async function saveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveMsg(null);
    try {
      await apiFetch("/api/blend-admin/billing", {
        method: "PUT",
        body: JSON.stringify({
          tiers: draftToTiers(tiers),
          dueDays: Number(dueDays) || 0,
          paymentInfo: paymentInfo.trim() || null,
        }),
      });
      setConfig({
        tiers: draftToTiers(tiers),
        dueDays: Number(dueDays) || 0,
        paymentInfo: paymentInfo.trim() || null,
      });
      setSaveMsg({ ok: true, text: "Guardado. Aplica a las facturas que se generen de ahora en más." });
      // Con planes nuevos puede haber facturas que antes no se podían generar.
      loadInvoices();
    } catch (err) {
      setSaveMsg({ ok: false, text: (err as ApiError).message });
    } finally {
      setSaving(false);
    }
  }

  function replaceInvoice(u: InvoiceDTO) {
    setData((d) =>
      d && {
        ...d,
        invoices: d.invoices.map((i) => (i.id === u.id ? u : i)),
      }
    );
  }

  // Los KPIs se recalculan del lado del cliente para reflejar al toque un
  // "Marcar pagada" sin volver a pedir todo.
  const kpis = useMemo(() => {
    if (!data) return null;
    const pending = data.invoices.filter((i) => i.status === "PENDING");
    const overdue = pending.filter((i) => isOverdue(i));
    return {
      pendingTotal: pending.reduce((s, i) => s + i.total, 0),
      pendingCount: pending.length,
      overdueTotal: overdue.reduce((s, i) => s + i.total, 0),
      overdueCount: overdue.length,
    };
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.invoices.filter((i) => {
      if (filter === "PENDING") return i.status === "PENDING";
      if (filter === "OVERDUE") return isOverdue(i);
      if (filter === "PAID") return i.status === "PAID";
      return true;
    });
  }, [data, filter]);

  const noScale = config !== null && config.tiers.length === 0;

  return (
    <div>
      <BlendAdminHeader />

      <main className="mx-auto max-w-5xl px-6 py-10">
        <h2 className="mb-6 text-2xl font-bold text-navy-900">Facturación</h2>

        {error && (
          <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
        )}

        {data && kpis && (
          <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard
              label="Por cobrar"
              value={formatCurrency(kpis.pendingTotal)}
              hint={`${kpis.pendingCount} factura${kpis.pendingCount === 1 ? "" : "s"}`}
            />
            <KpiCard
              label="Vencido"
              value={formatCurrency(kpis.overdueTotal)}
              hint={`${kpis.overdueCount} factura${kpis.overdueCount === 1 ? "" : "s"}`}
            />
            <KpiCard
              label={`Facturado ${periodLabel(data.summary.lastPeriod)}`}
              value={formatCurrency(data.summary.lastPeriodTotal)}
            />
            <KpiCard
              label={`${periodLabel(data.currentPeriod)} (en curso)`}
              value={formatCurrency(data.summary.currentEstimate)}
              hint="Estimado a hoy"
            />
          </div>
        )}

        {noScale && (
          <p className="mb-6 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Todavía no cargaste los planes: sin planes no se generan facturas.
          </p>
        )}

        <div className="mb-8 grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={saveConfig}
            className="flex flex-col gap-5 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm lg:col-span-1"
          >
            <div>
              <h3 className="text-lg font-bold text-navy-900">Planes</h3>
              <p className="text-sm text-neutral-500">
                Abono mensual según la cantidad de pedidos aceptados del mes. A
                un local puntual le podés poner planes propios desde su ficha.
              </p>
            </div>
            {config ? (
              <BillingTierEditor value={tiers} onChange={setTiers} />
            ) : (
              <p className="text-sm text-neutral-500">Cargando...</p>
            )}

            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-neutral-700">
                Vencimiento (días después de emitida)
              </label>
              <input
                type="number"
                min={0}
                max={90}
                value={dueDays}
                onChange={(e) => setDueDays(e.target.value)}
                className="w-28 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-navy-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-neutral-700">
                Cómo pagarle a Blend
              </label>
              <textarea
                value={paymentInfo}
                onChange={(e) => setPaymentInfo(e.target.value)}
                rows={3}
                placeholder={"Alias: ...\nCBU: ...\nTitular: ..."}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
              />
              <p className="text-xs text-neutral-400">
                Lo ven los locales en su panel y sale en el comprobante PDF.
              </p>
            </div>

            {saveMsg && (
              <p className={"text-sm " + (saveMsg.ok ? "text-green-700" : "text-red-600")}>
                {saveMsg.text}
              </p>
            )}
            <button
              type="submit"
              disabled={saving || !config}
              className="w-fit rounded-lg bg-navy-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-900 disabled:opacity-60"
            >
              {saving ? "Guardando..." : "Guardar"}
            </button>
          </form>

          <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
            <h3 className="text-lg font-bold text-navy-900">
              {data ? periodLabel(data.currentPeriod) : "Este mes"}, a hoy
            </h3>
            <p className="mb-4 text-sm text-neutral-500">
              Lo que se le facturaría a cada local si el mes cerrara hoy. La factura
              se emite el día 1 del mes que viene.
            </p>
            {!data ? (
              <p className="text-sm text-neutral-500">Cargando...</p>
            ) : data.current.length === 0 ? (
              <p className="text-sm text-neutral-400">
                Ningún local tiene la facturación activada. Se activa desde la ficha
                de cada local, con la fecha desde la que se le cobra.
              </p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {data.current.map((c) => (
                  <li key={c.tenantId} className="flex items-center justify-between py-2 text-sm">
                    <Link
                      href={`/blend-admin/tenants/${c.tenantId}`}
                      className="font-medium text-neutral-900 hover:underline"
                    >
                      {c.tenantName}
                    </Link>
                    {billingState(c.billingStartsAt).kind === "trial" ? (
                      <BillingStateBadge billingStartsAt={c.billingStartsAt} />
                    ) : c.total === null ? (
                      <span className="text-xs text-neutral-400">Sin planes</span>
                    ) : (
                      <span className="text-right">
                        <span className="font-semibold text-neutral-900">
                          {formatCurrency(c.total)}
                        </span>
                        <span className="block text-xs text-neutral-400">
                          {c.orderCount} pedidos · {c.planName}
                        </span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-xl font-bold text-navy-900">Facturas</h3>
          <div className="flex gap-1 text-sm">
            {(
              [
                ["ALL", "Todas"],
                ["PENDING", "Pendientes"],
                ["OVERDUE", "Vencidas"],
                ["PAID", "Pagadas"],
              ] as [Filter, string][]
            ).map(([f, label]) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={
                  "rounded-lg px-3 py-1.5 font-medium transition " +
                  (filter === f
                    ? "bg-navy-800 text-white"
                    : "text-neutral-600 hover:bg-neutral-100")
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!data ? (
          <p className="text-neutral-500">Cargando...</p>
        ) : (
          <BlendInvoicesTable
            invoices={filtered}
            showTenant
            paymentInfo={config?.paymentInfo}
            onChange={replaceInvoice}
          />
        )}
      </main>
    </div>
  );
}
