"use client";

import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { CONSENT_CHANNEL_LABELS } from "@/lib/marketing-shared";
import {
  GOAL_LABELS,
  STATUS_LABELS,
  canTransition,
  describeOffer,
  arDateInDays,
  describeScheduleDay,
  MAX_SCHEDULE_DAYS_UI,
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

// Respuesta de una tanda de envío.
interface DispatchProgress {
  sent: number;
  failed: number;
  skipped: number;
  retrying: number;
  stopped: null | "not_active" | "no_provider" | "quiet_hours" | "daily_limit" | "paused" | "cancelled" | "scheduled_later";
  finished: boolean;
  remaining: number;
  status: CampaignStatus | undefined;
}

const STOP_TEXT: Record<string, string> = {
  scheduled_later: "Todavía no es la fecha programada.",
  quiet_hours: "Ahora es horario de silencio (22:00 a 08:00): no se envía de noche. Retomá desde acá a partir de las 8.",
  daily_limit: "Se alcanzó el tope diario de Blend: 100 mails por día en total, entre todos los locales. Retomá mañana desde acá y sigue donde quedó.",
  paused: "El envío está pausado.",
  cancelled: "La campaña se canceló.",
  no_provider: "El canal ya no está conectado.",
  not_active: "La campaña no está enviándose.",
};

export default function CampaignsTab({ data, reload }: { data: CampaignsListDTO; reload: () => void }) {
  const [wizard, setWizard] = useState<WizardForm | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Avance del envío por campaña (texto que se muestra debajo de su fila).
  const [sendInfo, setSendInfo] = useState<Record<string, string>>({});
  // Campaña a la que se le está cambiando la fecha de envío, y la fecha elegida.
  const [rescheduling, setRescheduling] = useState<string | null>(null);
  const [newDate, setNewDate] = useState("");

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

  // Envía la campaña de a tandas hasta que no quede nada, o hasta que algo la frene (horario de
  // silencio, tope diario, pausa). Se puede cortar cerrando la pantalla y retomar después: cada
  // mensaje sale una sola vez, no importa cuántas veces se toque.
  async function sendBatches(id: string, programmed = false) {
    setBusy(id);
    setError(null);
    let sentHere = 0;
    const say = (text: string) => setSendInfo((prev) => ({ ...prev, [id]: text }));
    try {
      // Programada para más adelante: "Enviar ahora" primero quita la fecha.
      if (programmed) {
        await apiFetch(`/api/admin/marketing/campaigns/${id}/reschedule`, { method: "POST", body: JSON.stringify({ date: null }) });
      }
      for (let i = 0; i < 400; i++) {
        const r = await apiFetch<DispatchProgress>(`/api/admin/marketing/campaigns/${id}/dispatch`, { method: "POST" });
        sentHere += r.sent;
        const left = r.remaining.toLocaleString("es-AR");
        if (r.finished || r.status === "FINISHED" || r.status === "FAILED") {
          say(`Envío terminado: ${sentHere.toLocaleString("es-AR")} mails salieron en esta sesión.`);
          break;
        }
        if (r.stopped) {
          say(`${STOP_TEXT[r.stopped] ?? "El envío se detuvo."} Enviados en esta sesión: ${sentHere.toLocaleString("es-AR")}. Quedan ${left}.`);
          break;
        }
        if (r.sent + r.failed + r.skipped === 0) {
          // Nada salió en esta tanda: lo que queda espera su turno de reintento (2 minutos entre intentos).
          say(`Quedan ${left} mensajes esperando para reintentarse. Volvé a tocar el botón en unos minutos.`);
          break;
        }
        say(`Enviando… ${sentHere.toLocaleString("es-AR")} enviados, quedan ${left}.`);
      }
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
      reload();
    }
  }

  function audienceText(c: CampaignDTO): string {
    if (!c.segmentId) return "Sin audiencia elegida";
    return c.segmentName ? `Audiencia: ${c.segmentName}` : "Audiencia eliminada";
  }

  return (
    <div className="flex flex-col gap-5">
      {data.channels.EMAIL ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <strong>Email conectado.</strong> Los mails salen como “{data.context.storeName} vía Blend”, solo a clientes que
          aceptaron recibir promociones, y cada uno lleva su enlace para darse de baja. No se envía entre las 22:00 y las
          08:00, y hay un tope de 100 mails por día en todo Blend: si una campaña no entra, sigue al día siguiente.
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong>Próximamente: el envío de campañas está en desarrollo.</strong> Por ahora las campañas se arman y se
          revisan, y quedan guardadas como borrador hasta que se habilite el envío de mails.
        </div>
      )}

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
                {c.status === "SCHEDULED" && c.scheduledAt && new Date(c.scheduledAt).getTime() > Date.now() && (
                  <p className="mt-1 text-sm font-semibold text-sky-800">
                    Programada para el {describeScheduleDay(c.scheduledAt)}, por la mañana.
                  </p>
                )}
                {c.status === "CANCELLED" && c.cancelReason && (
                  <p className="mt-1 text-sm text-neutral-500">Motivo de la cancelación: {c.cancelReason}</p>
                )}
                <p className="mt-1 text-xs text-neutral-500">
                  Actualizada {new Date(c.updatedAt).toLocaleDateString("es-AR")}
                  {c.updatedBy ? ` por ${c.updatedBy}` : ""}
                </p>

                {sendInfo[c.id] && <p className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">{sendInfo[c.id]}</p>}

                {rescheduling === c.id && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-neutral-50 px-3 py-2 text-sm">
                    <span className="text-neutral-700">Nueva fecha de envío:</span>
                    <input
                      type="date"
                      value={newDate}
                      min={arDateInDays(1)}
                      max={arDateInDays(MAX_SCHEDULE_DAYS_UI)}
                      onChange={(e) => setNewDate(e.target.value)}
                      className="rounded-lg border border-neutral-300 px-2 py-1 text-sm"
                    />
                    <button
                      disabled={busy === c.id || !newDate}
                      onClick={() =>
                        run(c.id, async () => {
                          await apiFetch(`/api/admin/marketing/campaigns/${c.id}/reschedule`, { method: "POST", body: JSON.stringify({ date: newDate }) });
                          setRescheduling(null);
                        })
                      }
                      className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                    >
                      Guardar fecha
                    </button>
                    <button onClick={() => setRescheduling(null)} className="text-xs font-semibold text-neutral-500 hover:underline">
                      Cancelar
                    </button>
                  </div>
                )}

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
                          onClick={() => sendBatches(c.id, c.status === "SCHEDULED" && !!c.scheduledAt && new Date(c.scheduledAt).getTime() > Date.now())}
                          className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                        >
                          {busy === c.id ? "Enviando..." : c.status === "SCHEDULED" ? "Enviar ahora" : "Seguir enviando"}
                        </button>
                      )}
                      {c.status === "SCHEDULED" && (
                        <button
                          disabled={busy === c.id}
                          onClick={() => {
                            setRescheduling(rescheduling === c.id ? null : c.id);
                            setNewDate(c.scheduledAt ? new Date(c.scheduledAt).toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }) : arDateInDays(1));
                          }}
                          className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                        >
                          Cambiar fecha
                        </button>
                      )}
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
