"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import type { CampaignResultsDTO } from "@/lib/marketing-campaigns-shared";
import { EXCLUSION_LABELS, type ExclusionReason } from "@/lib/marketing-segments-shared";

// Resultados reales de una campaña. "Enviado", "entregado" y "compró" son números distintos y se
// muestran por separado; no se inventan aperturas ni clics.

const SKIP_LABELS: Record<string, string> = {
  revoked: "Pidió la baja antes del envío",
  no_consent: "Ya no tenía consentimiento",
  no_email: "No tenía email",
  invalid_email: "Su email no era válido",
  invalid_phone: "Su teléfono no servía",
  budget: "Se agotó el presupuesto",
  campaign_cancelled: "La campaña se canceló",
};

function Stat({ label, value, note, tone = "neutral" }: { label: string; value: string; note: string; tone?: "neutral" | "good" }) {
  return (
    <div className={"rounded-xl p-3 " + (tone === "good" ? "bg-emerald-50" : "bg-neutral-50")}>
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={"mt-0.5 text-2xl font-bold " + (tone === "good" ? "text-emerald-800" : "text-navy-900")}>{value}</p>
      <p className="mt-0.5 text-xs text-neutral-600">{note}</p>
    </div>
  );
}

export default function ResultsPanel({ campaignId }: { campaignId: string }) {
  const [data, setData] = useState<CampaignResultsDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<CampaignResultsDTO>(`/api/admin/marketing/campaigns/${campaignId}/results`)
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }, [campaignId]);

  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-neutral-500">Calculando los resultados...</p>;

  const n = (v: number) => v.toLocaleString("es-AR");
  const excluded = (Object.entries(data.recipients.reasons) as [ExclusionReason, number][]).filter(([, c]) => c > 0);
  const skipped = Object.entries(data.messages.skippedReasons);

  if (!data.frozen) {
    return (
      <section className="rounded-2xl border border-neutral-200 p-4">
        <p className="text-sm font-bold text-navy-900">Resultados</p>
        <p className="mt-1 text-sm text-neutral-600">
          Esta campaña nunca se envió, así que no tiene resultados: ni destinatarios, ni mensajes, ni ventas.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-neutral-200 p-4">
      <p className="text-sm font-bold text-navy-900">Resultados</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Destinatarios" value={n(data.recipients.eligible)} note={`de ${n(data.recipients.total)} clientes de la audiencia`} />
        <Stat label="Enviados" value={n(data.messages.sent)} note="Mensajes que el proveedor aceptó" />
        <Stat label="Entregados" value={n(data.messages.delivered)} note="Entrega confirmada por el proveedor" />
        <Stat label="Cupones canjeados" value={`${n(data.coupons.redeemed)} de ${n(data.coupons.issued)}`} note="Cupones usados en un pedido" />
        <Stat label="Pedidos entregados" value={n(data.orders.completed)} note={data.orders.inProgress > 0 ? `y ${n(data.orders.inProgress)} todavía en curso (no cuentan)` : "Solo cuentan los pedidos entregados"} tone="good" />
        <Stat label="Ventas atribuidas" value={formatCurrency(data.revenue.attributed)} note={`Con ${formatCurrency(data.revenue.discountGiven)} de descuento otorgado`} tone="good" />
      </div>

      {(data.messages.failed > 0 || data.messages.queued > 0) && (
        <p className="mt-3 text-sm text-neutral-700">
          {data.messages.failed > 0 && <span>{n(data.messages.failed)} mensajes fallaron. </span>}
          {data.messages.queued > 0 && <span>{n(data.messages.queued)} esperan su turno o un reintento.</span>}
        </p>
      )}

      {skipped.length > 0 && (
        <div className="mt-3 text-sm text-neutral-700">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">No se enviaron ({n(data.messages.skipped)})</p>
          <ul className="mt-1 space-y-0.5">
            {skipped.map(([reason, c]) => (
              <li key={reason}>
                {c} · {SKIP_LABELS[reason] ?? reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {excluded.length > 0 && (
        <div className="mt-3 text-sm text-neutral-700">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Quedaron afuera de la audiencia ({n(data.recipients.excluded)})</p>
          <ul className="mt-1 space-y-0.5">
            {excluded.map(([reason, c]) => (
              <li key={reason}>
                {c} · {EXCLUSION_LABELS[reason]}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-4 rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
        {data.attribution} No se muestran aperturas ni clics porque no hay forma confiable de medirlos, ni retorno de la
        inversión porque faltan los costos de mensajería y tu margen.
      </p>
    </section>
  );
}
