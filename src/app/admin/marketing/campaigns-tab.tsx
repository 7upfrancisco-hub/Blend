"use client";

import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { CONSENT_CHANNEL_LABELS } from "@/lib/marketing-shared";
import {
  GOAL_LABELS,
  STATUS_LABELS,
  canTransition,
  describeOffer,
  type CampaignDTO,
  type CampaignStatus,
  type CampaignsListDTO,
} from "@/lib/marketing-campaigns-shared";
import CampaignWizard, { NEW_FORM, formFromCampaign, type WizardForm } from "./campaign-wizard";

// Pestaña "Campañas": listado, estado de cada una y el asistente para armarlas.

const STATUS_STYLE: Record<CampaignStatus, string> = {
  DRAFT: "bg-neutral-100 text-neutral-700",
  VALIDATING: "bg-sky-100 text-sky-700",
  SCHEDULED: "bg-sky-100 text-sky-700",
  SENDING: "bg-sky-100 text-sky-700",
  FINISHED: "bg-emerald-100 text-emerald-700",
  PAUSED: "bg-amber-100 text-amber-800",
  CANCELLED: "bg-red-100 text-red-700",
  FAILED: "bg-red-100 text-red-700",
};

export default function CampaignsTab({ data, reload }: { data: CampaignsListDTO; reload: () => void }) {
  const [wizard, setWizard] = useState<WizardForm | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const visible = data.campaigns.filter((c) => showCancelled || c.status !== "CANCELLED");
  const cancelledCount = data.campaigns.filter((c) => c.status === "CANCELLED").length;

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      reload();
      setCancelling(null);
      setReason("");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  function audienceText(c: CampaignDTO): string {
    if (!c.segmentId) return "Sin audiencia elegida";
    return c.segmentName ? `Audiencia: ${c.segmentName}` : "Audiencia eliminada";
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <strong>Todavía no se pueden enviar campañas:</strong> ningún canal está conectado. Por ahora las campañas se
        arman y se revisan, y quedan guardadas como borrador.
      </div>

      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-navy-900">Mis campañas</h3>
          <p className="text-sm text-neutral-500">Cada campaña une una audiencia, una oferta opcional y un mensaje.</p>
        </div>
        <button
          onClick={() => setWizard(NEW_FORM)}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
        >
          Nueva campaña
        </button>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
          {data.campaigns.length === 0
            ? "Todavía no armaste ninguna campaña. Tocá “Nueva campaña” y el asistente te guía paso a paso."
            : "No hay campañas activas. Las canceladas están ocultas."}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((c) => {
            const offer = describeOffer(c);
            const draft = c.status === "DRAFT";
            // Se puede cancelar lo que todavía no terminó.
            const cancellable = canTransition(c.status, "CANCELLED");
            return (
              <li key={c.id} className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-navy-900">{c.name}</p>
                  <span className={"rounded-full px-2 py-0.5 text-xs font-semibold " + STATUS_STYLE[c.status]}>
                    {STATUS_LABELS[c.status]}
                  </span>
                </div>
                <p className="mt-1 text-sm text-neutral-600">
                  {GOAL_LABELS[c.goal]} · {CONSENT_CHANNEL_LABELS[c.channel]} · {audienceText(c)} ·{" "}
                  {offer ? `Oferta ${offer}` : "Sin oferta"}
                </p>
                {c.status === "CANCELLED" && c.cancelReason && (
                  <p className="mt-1 text-sm text-neutral-500">Motivo de la cancelación: {c.cancelReason}</p>
                )}
                <p className="mt-1 text-xs text-neutral-500">
                  Actualizada {new Date(c.updatedAt).toLocaleDateString("es-AR")}
                  {c.updatedBy ? ` por ${c.updatedBy}` : ""}
                </p>

                <div className="mt-3 flex flex-wrap gap-2">
                  {cancelling === c.id ? (
                    <>
                      <input
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={200}
                        placeholder="¿Por qué la cancelás?"
                        className="min-w-[220px] flex-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                      />
                      <button
                        disabled={busy === c.id || reason.trim().length < 3}
                        onClick={() =>
                          run(c.id, () =>
                            apiFetch(`/api/admin/marketing/campaigns/${c.id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) })
                          )
                        }
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Confirmar cancelación
                      </button>
                      <button
                        onClick={() => {
                          setCancelling(null);
                          setReason("");
                        }}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
                      >
                        Volver
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setWizard(formFromCampaign(c))}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                      >
                        {draft ? "Editar y revisar" : "Ver resultados"}
                      </button>
                      {(c.status === "SCHEDULED" || c.status === "SENDING") && (
                        <button
                          disabled={busy === c.id}
                          onClick={() => run(c.id, () => apiFetch(`/api/admin/marketing/campaigns/${c.id}/pause`, { method: "POST" }))}
                          className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                        >
                          Pausar envío
                        </button>
                      )}
                      {c.status === "PAUSED" && (
                        <button
                          disabled={busy === c.id}
                          onClick={() => run(c.id, () => apiFetch(`/api/admin/marketing/campaigns/${c.id}/resume`, { method: "POST" }))}
                          className="rounded-lg border border-emerald-300 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                        >
                          Reanudar envío
                        </button>
                      )}
                      <button
                        disabled={busy === c.id}
                        onClick={() => run(c.id, () => apiFetch(`/api/admin/marketing/campaigns/${c.id}/duplicate`, { method: "POST" }))}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        Duplicar
                      </button>
                      {cancellable && (
                        <button
                          onClick={() => setCancelling(c.id)}
                          className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          Cancelar campaña
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {cancelledCount > 0 && (
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
          Mostrar canceladas ({cancelledCount})
        </label>
      )}

      {wizard && (
        <CampaignWizard
          key={wizard.id ?? "nueva"}
          initial={wizard}
          data={data}
          onClose={() => setWizard(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}
