"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import {
  CONSENT_CHANNELS,
  CONSENT_CHANNEL_LABELS,
  CONSENT_SOURCE_LABELS,
  type ConsentChannel,
  type ConsentDTO,
  type CustomerConsentDTO,
} from "@/lib/marketing-shared";

// Consentimiento del cliente para recibir promociones (Blend Marketing), dentro de la
// ficha del cliente. Sin registro = el cliente no aceptó: no se le puede mandar nada.

function fmt(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function StatusBadge({ consent }: { consent: ConsentDTO | undefined }) {
  if (!consent) {
    return (
      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-600">
        Sin consentimiento
      </span>
    );
  }
  return consent.status === "GRANTED" ? (
    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
      Aceptó
    </span>
  ) : (
    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
      Pidió la baja
    </span>
  );
}

export default function ConsentPanel({
  customerId,
  hasEmail,
}: {
  customerId: string;
  hasEmail: boolean;
}) {
  const [data, setData] = useState<CustomerConsentDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Canal en el que se está por registrar un cambio, y la acción.
  const [editing, setEditing] = useState<{ channel: ConsentChannel; action: "grant" | "revoke" } | null>(
    null
  );
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<CustomerConsentDTO>(`/api/admin/marketing/customers/${customerId}/consent`)
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }, [customerId]);

  async function save() {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      const next = await apiFetch<CustomerConsentDTO>(
        `/api/admin/marketing/customers/${customerId}/consent`,
        {
          method: "POST",
          body: JSON.stringify({ channel: editing.channel, action: editing.action, note }),
        }
      );
      setData(next);
      setEditing(null);
      setNote("");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  if (!data) {
    return error ? (
      <p className="px-0 text-sm text-red-600">{error}</p>
    ) : (
      <p className="text-sm text-neutral-500">Cargando...</p>
    );
  }

  return (
    <div className="text-sm">
      <ul className="space-y-3">
        {CONSENT_CHANNELS.map((channel) => {
          const consent = data.consents.find((c) => c.channel === channel);
          const isEditing = editing?.channel === channel;
          const noEmail = channel === "EMAIL" && !hasEmail;
          return (
            <li key={channel} className="rounded-lg border border-neutral-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-neutral-900">{CONSENT_CHANNEL_LABELS[channel]}</span>
                  <StatusBadge consent={consent} />
                </div>
                {!isEditing && (
                  <div className="flex gap-2">
                    {consent?.status !== "GRANTED" && (
                      <button
                        type="button"
                        disabled={noEmail}
                        onClick={() => {
                          setEditing({ channel, action: "grant" });
                          setNote("");
                          setError(null);
                        }}
                        className="rounded-lg border border-neutral-300 px-3 py-1 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Registrar consentimiento
                      </button>
                    )}
                    {consent?.status === "GRANTED" && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing({ channel, action: "revoke" });
                          setNote("");
                          setError(null);
                        }}
                        className="rounded-lg border border-red-200 px-3 py-1 text-xs font-semibold text-red-700 transition hover:bg-red-50"
                      >
                        Registrar baja
                      </button>
                    )}
                  </div>
                )}
              </div>

              {consent && (
                <p className="mt-1 text-xs text-neutral-500">
                  {fmt(consent.changedAt)} · {CONSENT_SOURCE_LABELS[consent.source]}
                  {consent.evidence ? ` · ${consent.evidence}` : ""}
                </p>
              )}
              {noEmail && (
                <p className="mt-1 text-xs text-neutral-500">
                  Este cliente no tiene email cargado, así que no se puede registrar el consentimiento por email.
                </p>
              )}
              {channel === "WHATSAPP" && (
                <p className="mt-1 text-xs text-neutral-500">
                  El canal de WhatsApp todavía no está conectado: por ahora solo queda registrado.
                </p>
              )}

              {isEditing && editing && (
                <div className="mt-3">
                  <label className="block text-xs font-semibold text-neutral-600">
                    {editing.action === "grant"
                      ? "¿Cómo y cuándo aceptó recibir promociones?"
                      : "¿Cómo y cuándo pidió la baja?"}
                  </label>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={200}
                    placeholder={
                      editing.action === "grant"
                        ? "Ej.: lo aceptó en el local el 15/10"
                        : "Ej.: pidió la baja por WhatsApp"
                    }
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
                  />
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={save}
                      disabled={saving || note.trim().length < 3}
                      className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
                    >
                      {saving ? "Guardando..." : "Confirmar"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      disabled={saving}
                      className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 transition hover:bg-neutral-50"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {data.events.length > 0 && (
        <details className="mt-3 text-neutral-600">
          <summary className="cursor-pointer text-xs font-semibold text-neutral-500">
            Historial de cambios
          </summary>
          <ul className="mt-1 space-y-0.5 text-xs">
            {data.events.map((e) => (
              <li key={e.id}>
                {fmt(e.changedAt)} · {CONSENT_CHANNEL_LABELS[e.channel]} ·{" "}
                {e.status === "GRANTED" ? "aceptó" : "baja"} · {CONSENT_SOURCE_LABELS[e.source]}
                {e.actor ? ` (${e.actor})` : ""}
                {e.evidence ? ` · ${e.evidence}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
