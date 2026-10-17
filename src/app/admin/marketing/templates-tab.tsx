"use client";

import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { CONSENT_CHANNEL_LABELS, type ConsentChannel } from "@/lib/marketing-shared";
import {
  BODY_MAX,
  NAME_MAX,
  STARTER_TEMPLATES,
  SUBJECT_MAX,
  validateTemplate,
  type CampaignsListDTO,
  type TemplateDTO,
} from "@/lib/marketing-campaigns-shared";
import PhonePreview from "./phone-preview";
import VariableChips from "./variable-chips";

// Pestaña "Plantillas": mensajes reutilizables con variables y vista previa.

interface Draft {
  id?: string;
  name: string;
  channel: ConsentChannel;
  subject: string;
  body: string;
}

const EMPTY: Draft = { name: "", channel: "EMAIL", subject: "", body: "" };
const inputClass =
  "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

export default function TemplatesTab({ data, reload }: { data: CampaignsListDTO; reload: () => void }) {
  const [editing, setEditing] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      reload();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
      setConfirmDelete(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-navy-900">Mis plantillas</h3>
            <p className="text-sm text-neutral-500">
              Mensajes que podés reutilizar en tus campañas. Cada campaña guarda su propia copia del texto.
            </p>
          </div>
          <button
            onClick={() => setEditing(EMPTY)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Nueva plantilla
          </button>
        </div>

        {data.templates.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
            Todavía no creaste plantillas. Empezá con una de las de ejemplo de abajo o creá una nueva.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.templates.map((t) => (
              <li key={t.id} className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-navy-900">{t.name}</p>
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-600">
                    {CONSENT_CHANNEL_LABELS[t.channel]}
                  </span>
                </div>
                {t.subject && <p className="mt-1 text-sm font-medium text-neutral-800">{t.subject}</p>}
                <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-neutral-600">{t.body}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {confirmDelete === t.id ? (
                    <>
                      <span className="self-center text-sm text-neutral-700">
                        ¿Eliminar &ldquo;{t.name}&rdquo;? Las campañas ya armadas no cambian.
                      </span>
                      <button
                        disabled={busy === t.id}
                        onClick={() => run(t.id, () => apiFetch(`/api/admin/marketing/templates/${t.id}`, { method: "DELETE" }))}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Sí, eliminar
                      </button>
                      <button
                        onClick={() => setConfirmDelete(null)}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => setEditing({ id: t.id, name: t.name, channel: t.channel, subject: t.subject ?? "", body: t.body })}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                      >
                        Ver y editar
                      </button>
                      <button
                        disabled={busy === t.id}
                        onClick={() => run(t.id, () => apiFetch(`/api/admin/marketing/templates/${t.id}/duplicate`, { method: "POST" }))}
                        className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        Duplicar
                      </button>
                      <button
                        onClick={() => setConfirmDelete(t.id)}
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        Eliminar
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-lg font-bold text-navy-900">Plantillas de ejemplo</h3>
        <p className="mb-3 text-sm text-neutral-500">Textos para arrancar. Los copiás a una plantilla propia y los cambiás a tu gusto.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {STARTER_TEMPLATES.map((s) => (
            <div key={s.key} className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
              <p className="font-bold text-navy-900">{s.name}</p>
              <p className="mt-1 flex-1 text-sm text-neutral-600">{s.description}</p>
              <button
                onClick={() => setEditing({ name: s.name, channel: s.channel, subject: s.subject, body: s.body })}
                className="mt-3 self-start rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                Usar como base
              </button>
            </div>
          ))}
        </div>
      </section>

      {editing && (
        <TemplateEditor
          initial={editing}
          data={data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function TemplateEditor({
  initial,
  data,
  onClose,
  onSaved,
}: {
  initial: Draft;
  data: CampaignsListDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const issues = validateTemplate({ channel: draft.channel, subject: draft.subject, body: draft.body });
  // Mientras la plantilla está vacía, no se muestran los errores de "falta escribir".
  const shown = draft.body.trim() || draft.subject.trim() ? issues : [];

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(draft.id ? `/api/admin/marketing/templates/${draft.id}` : "/api/admin/marketing/templates", {
        method: draft.id ? "PATCH" : "POST",
        body: JSON.stringify({
          name: draft.name,
          channel: draft.channel,
          subject: draft.channel === "EMAIL" ? draft.subject : null,
          body: draft.body,
        }),
      });
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-6" onClick={onClose}>
      <div className="my-auto w-full max-w-4xl rounded-2xl bg-white p-5 shadow-xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="text-lg font-bold text-navy-900">{draft.id ? "Editar plantilla" : "Nueva plantilla"}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md px-2 py-0.5 text-xl leading-none text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            ×
          </button>
        </div>

        <div className="grid gap-6 md:grid-cols-[1fr_300px]">
          <div className="flex flex-col gap-3">
            <label className="block text-xs font-semibold text-neutral-600">
              Nombre
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                maxLength={NAME_MAX}
                className={inputClass + " mt-1 font-normal"}
              />
            </label>
            <label className="block text-xs font-semibold text-neutral-600">
              Canal
              <select
                value={draft.channel}
                onChange={(e) => setDraft({ ...draft, channel: e.target.value as ConsentChannel })}
                className={inputClass + " mt-1 font-normal"}
              >
                <option value="EMAIL">Email</option>
                <option value="WHATSAPP">WhatsApp</option>
              </select>
            </label>
            {draft.channel === "EMAIL" && (
              <label className="block text-xs font-semibold text-neutral-600">
                Asunto
                <input
                  value={draft.subject}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                  maxLength={SUBJECT_MAX}
                  className={inputClass + " mt-1 font-normal"}
                />
              </label>
            )}
            <div>
              <label className="block text-xs font-semibold text-neutral-600">
                Mensaje
                <textarea
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                  maxLength={BODY_MAX}
                  rows={7}
                  className={inputClass + " mt-1 font-normal"}
                />
              </label>
              <VariableChips hasOffer={false} onInsert={(v) => setDraft((d) => ({ ...d, body: d.body + v }))} />
              <p className="mt-1 text-xs text-neutral-500">
                {draft.body.length}/{BODY_MAX} letras. El mensaje es texto plano.
              </p>
            </div>

            {shown.length > 0 && (
              <ul className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {shown.map((i) => (
                  <li key={i.message}>{i.message}</li>
                ))}
              </ul>
            )}
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          </div>

          <PhonePreview
            channel={draft.channel}
            subject={draft.channel === "EMAIL" ? draft.subject : ""}
            body={draft.body}
            offer={{ offerType: "PERCENT", offerValue: 15, offerValidDays: 7 }}
            context={data.context}
          />
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-neutral-50"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving || !draft.name.trim() || issues.length > 0}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
          >
            {saving ? "Guardando..." : draft.id ? "Guardar cambios" : "Guardar plantilla"}
          </button>
        </div>
      </div>
    </div>
  );
}

export type { TemplateDTO };
