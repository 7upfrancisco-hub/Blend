"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import { CONSENT_CHANNEL_LABELS, type ConsentChannel } from "@/lib/marketing-shared";
import { EXCLUSION_LABELS, type ExclusionReason } from "@/lib/marketing-segments-shared";
import {
  BODY_MAX,
  GOALS,
  GOAL_LABELS,
  MAX_EXCLUDED_SEGMENTS,
  MAX_SCHEDULE_DAYS_UI,
  NAME_MAX,
  OFFER_MAX_DAYS,
  STARTER_TEMPLATES,
  SUBJECT_MAX,
  arDateInDays,
  describeOffer,
  validateContent,
  type CampaignDTO,
  type CampaignGoal,
  type CampaignReviewDTO,
  type CampaignsListDTO,
  type ContentInput,
  type Issue,
  type OfferType,
} from "@/lib/marketing-campaigns-shared";
import PhonePreview from "./phone-preview";
import ResultsPanel from "./results-panel";
import VariableChips from "./variable-chips";

// Asistente de campañas: objetivo, audiencia, oferta, mensaje y revisión final. Guarda siempre
// como borrador. No envía nada: el envío todavía no existe y la pantalla lo dice.

interface Form {
  id?: string;
  readOnly: boolean;
  name: string;
  goal: CampaignGoal;
  channel: ConsentChannel;
  segmentId: string | null;
  excludeSegmentIds: string[];
  subject: string;
  body: string;
  offerType: OfferType;
  // Los números se editan como texto para poder dejarlos vacíos.
  offerValue: string;
  offerValidDays: string;
  offerMinPurchase: string;
  budgetCap: string;
}

export const NEW_FORM: Form = {
  readOnly: false,
  name: "",
  goal: "REACTIVATION",
  channel: "EMAIL",
  segmentId: null,
  excludeSegmentIds: [],
  subject: "",
  body: "",
  offerType: "NONE",
  offerValue: "",
  offerValidDays: "7",
  offerMinPurchase: "",
  budgetCap: "",
};

export function formFromCampaign(c: CampaignDTO): Form {
  const s = (n: number | null) => (n === null ? "" : String(n));
  return {
    id: c.id,
    readOnly: c.status !== "DRAFT",
    name: c.name,
    goal: c.goal,
    channel: c.channel,
    segmentId: c.segmentId,
    excludeSegmentIds: c.excludeSegmentIds,
    subject: c.subject ?? "",
    body: c.body,
    offerType: c.offerType,
    offerValue: s(c.offerValue),
    offerValidDays: s(c.offerValidDays),
    offerMinPurchase: s(c.offerMinPurchase),
    budgetCap: s(c.budgetCap),
  };
}

const num = (s: string): number | null => (s.trim() === "" ? null : Number(s));

function toContent(f: Form): ContentInput {
  const hasOffer = f.offerType !== "NONE";
  return {
    channel: f.channel,
    subject: f.subject,
    body: f.body,
    offerType: f.offerType,
    offerValue: hasOffer ? num(f.offerValue) : null,
    offerMinPurchase: hasOffer ? num(f.offerMinPurchase) : null,
    offerValidDays: hasOffer ? num(f.offerValidDays) : null,
    budgetCap: num(f.budgetCap),
  };
}

// Lo que el servidor acepta guardar (un borrador puede estar incompleto, pero no tener números rotos).
function saveProblem(f: Form): string | null {
  if (!f.name.trim()) return "Poné un nombre interno a la campaña.";
  const c = toContent(f);
  const bad = (n: number | null) => n !== null && (!Number.isFinite(n) || n < 0 || n > 1_000_000_000);
  if (bad(c.offerValue) || bad(c.offerMinPurchase) || bad(c.budgetCap)) return "Revisá los montos: tienen que ser números positivos.";
  if (c.offerValidDays !== null && (!Number.isInteger(c.offerValidDays) || c.offerValidDays < 1 || c.offerValidDays > OFFER_MAX_DAYS)) {
    return `Los días de vigencia tienen que ser un número entero entre 1 y ${OFFER_MAX_DAYS}.`;
  }
  return null;
}

function payload(f: Form) {
  const c = toContent(f);
  return {
    name: f.name,
    goal: f.goal,
    channel: f.channel,
    segmentId: f.segmentId,
    excludeSegmentIds: f.excludeSegmentIds,
    subject: f.channel === "EMAIL" ? f.subject.trim() || null : null,
    body: f.body,
    offerType: f.offerType,
    offerValue: c.offerValue,
    offerMinPurchase: c.offerMinPurchase,
    offerValidDays: c.offerValidDays,
    budgetCap: c.budgetCap,
  };
}

const STEPS = ["Objetivo", "Audiencia", "Oferta", "Mensaje", "Revisión"];
const inputClass =
  "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;
  const style = { error: "bg-red-50 text-red-700", warning: "bg-amber-50 text-amber-800", info: "bg-sky-50 text-sky-800" };
  return (
    <ul className="mt-3 flex flex-col gap-1.5">
      {issues.map((i, k) => (
        <li key={k} className={"rounded-lg px-3 py-2 text-sm " + style[i.level]}>
          {i.message}
        </li>
      ))}
    </ul>
  );
}

export default function CampaignWizard({
  initial,
  data,
  onClose,
  onChanged,
}: {
  initial: Form;
  data: CampaignsListDTO;
  onClose: () => void;
  // Se guardó algo: la lista de atrás se actualiza.
  onChanged: () => void;
}) {
  const [form, setForm] = useState<Form>(initial);
  const [step, setStep] = useState(initial.readOnly ? 4 : 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<CampaignReviewDTO | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const content = toContent(form);
  const issues = validateContent(content);
  const hasOffer = form.offerType !== "NONE";

  // Guarda el borrador (lo crea la primera vez). Devuelve el id o null si no se pudo.
  const save = useCallback(async (): Promise<string | null> => {
    const problem = saveProblem(form);
    if (problem) {
      setError(problem);
      return null;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await apiFetch<CampaignDTO>(
        form.id ? `/api/admin/marketing/campaigns/${form.id}` : "/api/admin/marketing/campaigns",
        { method: form.id ? "PATCH" : "POST", body: JSON.stringify(payload(form)) }
      );
      setForm((f) => ({ ...f, id: saved.id }));
      setSavedAt(new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }));
      onChanged();
      return saved.id;
    } catch (err) {
      setError((err as ApiError).message);
      return null;
    } finally {
      setSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  async function loadReview(id: string) {
    setReviewing(true);
    try {
      setReview(await apiFetch<CampaignReviewDTO>(`/api/admin/marketing/campaigns/${id}/review`));
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setReviewing(false);
    }
  }

  // Al llegar a la revisión de un borrador se guarda primero, así revisa lo que está escrito.
  async function goTo(next: number) {
    setError(null);
    if (next === 4) {
      let id = form.id ?? null;
      if (!form.readOnly) id = await save();
      if (!id) return;
      setStep(4);
      void loadReview(id);
      return;
    }
    setStep(next);
  }

  useEffect(() => {
    if (initial.readOnly && initial.id) void loadReview(initial.id);
  }, [initial.id, initial.readOnly]);

  function insertVariable(v: string) {
    const el = bodyRef.current;
    if (!el) return set({ body: form.body + v });
    const start = el.selectionStart ?? form.body.length;
    const end = el.selectionEnd ?? form.body.length;
    set({ body: form.body.slice(0, start) + v + form.body.slice(end) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + v.length, start + v.length);
    });
  }

  function useTemplate(value: string) {
    if (!value) return;
    const [kind, key] = value.split(":");
    const t =
      kind === "own"
        ? data.templates.find((x) => x.id === key)
        : STARTER_TEMPLATES.find((x) => x.key === key);
    if (!t) return;
    set({ subject: t.subject ?? "", body: t.body });
  }

  const ownTemplates = data.templates.filter((t) => t.channel === form.channel);
  const otherSegments = data.segments.filter((s) => s.id !== form.segmentId);
  const readOnly = form.readOnly;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-6" onClick={onClose}>
      <div className="my-auto w-full max-w-5xl rounded-2xl bg-white p-5 shadow-xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-navy-900">
              {readOnly ? "Campaña" : form.id ? "Editar campaña" : "Nueva campaña"}
              {form.name.trim() ? `: ${form.name}` : ""}
            </h3>
            {readOnly && <p className="text-sm text-neutral-500">Esta campaña ya no es un borrador, así que solo se puede mirar o duplicar.</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md px-2 py-0.5 text-xl leading-none text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            ×
          </button>
        </div>

        <ol className="mb-5 flex flex-wrap gap-1 border-b border-neutral-200">
          {STEPS.map((label, i) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => void goTo(i)}
                className={
                  "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition " +
                  (step === i ? "border-brand-600 text-brand-700" : "border-transparent text-neutral-500 hover:text-neutral-800")
                }
              >
                <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-neutral-100 text-xs font-bold text-neutral-600">
                  {i + 1}
                </span>
                {label}
              </button>
            </li>
          ))}
        </ol>

        <fieldset disabled={readOnly || saving} className="min-w-0 border-0 p-0">
          {step === 0 && (
            <div className="flex max-w-xl flex-col gap-4">
              <label className="block text-xs font-semibold text-neutral-600">
                Nombre interno (solo lo ves vos)
                <input
                  value={form.name}
                  onChange={(e) => set({ name: e.target.value })}
                  maxLength={NAME_MAX}
                  placeholder="Ej.: Volver a conquistar octubre"
                  className={inputClass + " mt-1 font-normal"}
                />
              </label>
              <div>
                <p className="mb-1 text-xs font-semibold text-neutral-600">¿Qué querés lograr?</p>
                <div className="flex flex-col gap-1.5">
                  {GOALS.map((g) => (
                    <label key={g} className="flex items-center gap-2 text-sm text-neutral-800">
                      <input type="radio" name="goal" checked={form.goal === g} onChange={() => set({ goal: g })} />
                      {GOAL_LABELS[g]}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="flex max-w-2xl flex-col gap-5">
              <div>
                <label className="block text-xs font-semibold text-neutral-600">
                  Audiencia
                  <select
                    value={form.segmentId ?? ""}
                    onChange={(e) =>
                      set({
                        segmentId: e.target.value || null,
                        excludeSegmentIds: form.excludeSegmentIds.filter((id) => id !== e.target.value),
                      })
                    }
                    className={inputClass + " mt-1 font-normal"}
                  >
                    <option value="">Elegí una audiencia…</option>
                    {data.segments.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.matched === null ? " (no se puede leer)" : ` — ${s.matched} clientes hoy`}
                      </option>
                    ))}
                  </select>
                </label>
                {data.segments.length === 0 && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    Todavía no tenés audiencias guardadas. Creá una en la pestaña &ldquo;Audiencias&rdquo; y volvé.
                  </p>
                )}
                <p className="mt-1 text-xs text-neutral-500">
                  La audiencia se recalcula cada vez que revisás la campaña. Solo llegan los clientes que aceptaron recibir
                  promociones por el canal elegido.
                </p>
              </div>

              <div>
                <p className="text-xs font-semibold text-neutral-600">
                  Excluir a los clientes que estén en estas audiencias (opcional, hasta {MAX_EXCLUDED_SEGMENTS})
                </p>
                {otherSegments.length === 0 ? (
                  <p className="mt-1 text-sm text-neutral-500">No hay otras audiencias para excluir.</p>
                ) : (
                  <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-neutral-200 p-1 text-sm">
                    {otherSegments.map((s) => {
                      const checked = form.excludeSegmentIds.includes(s.id);
                      return (
                        <li key={s.id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-neutral-50">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!checked && form.excludeSegmentIds.length >= MAX_EXCLUDED_SEGMENTS}
                              onChange={(e) =>
                                set({
                                  excludeSegmentIds: e.target.checked
                                    ? [...form.excludeSegmentIds, s.id]
                                    : form.excludeSegmentIds.filter((id) => id !== s.id),
                                })
                              }
                            />
                            {s.name}
                            <span className="text-xs text-neutral-500">{s.matched === null ? "" : `${s.matched} clientes`}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="flex max-w-xl flex-col gap-4">
              <div className="flex flex-wrap gap-4 text-sm text-neutral-800">
                {(
                  [
                    ["NONE", "Sin oferta"],
                    ["PERCENT", "Descuento en %"],
                    ["FIXED", "Descuento en $"],
                  ] as [OfferType, string][]
                ).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2">
                    <input type="radio" name="offer" checked={form.offerType === value} onChange={() => set({ offerType: value })} />
                    {label}
                  </label>
                ))}
              </div>

              {hasOffer && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-neutral-600">
                    {form.offerType === "PERCENT" ? "Porcentaje de descuento" : "Monto del descuento ($)"}
                    <input value={form.offerValue} onChange={(e) => set({ offerValue: e.target.value })} inputMode="decimal" className={inputClass + " mt-1 font-normal"} />
                  </label>
                  <label className="block text-xs font-semibold text-neutral-600">
                    Días que se puede usar
                    <input value={form.offerValidDays} onChange={(e) => set({ offerValidDays: e.target.value })} inputMode="numeric" className={inputClass + " mt-1 font-normal"} />
                  </label>
                  <label className="block text-xs font-semibold text-neutral-600">
                    Compra mínima ($, opcional)
                    <input value={form.offerMinPurchase} onChange={(e) => set({ offerMinPurchase: e.target.value })} inputMode="decimal" className={inputClass + " mt-1 font-normal"} />
                  </label>
                  <label className="block text-xs font-semibold text-neutral-600">
                    Presupuesto total en descuentos ($, opcional)
                    <input value={form.budgetCap} onChange={(e) => set({ budgetCap: e.target.value })} inputMode="decimal" className={inputClass + " mt-1 font-normal"} />
                  </label>
                </div>
              )}
              <IssueList issues={issues.filter((i) => i.area === "offer" || i.area === "budget")} />
              <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                {data.channels.EMAIL
                  ? "Cada cliente recibe en su mail su propio código de descuento, de un solo uso y válido solo para su teléfono."
                  : "Por ahora la oferta solo se define y se ve en la vista previa. Cuando haya un canal conectado, cada cliente va a recibir su propio código de descuento de un solo uso."}
              </p>
            </div>
          )}

          {step === 3 && (
            <div className="grid gap-6 md:grid-cols-[1fr_300px]">
              <div className="flex flex-col gap-3">
                <label className="block text-xs font-semibold text-neutral-600">
                  Canal
                  <select value={form.channel} onChange={(e) => set({ channel: e.target.value as ConsentChannel })} className={inputClass + " mt-1 font-normal"}>
                    <option value="EMAIL">Email{data.channels.EMAIL ? "" : " (próximamente)"}</option>
                    <option value="WHATSAPP">WhatsApp{data.channels.WHATSAPP ? "" : " (pendiente de conexión)"}</option>
                  </select>
                </label>
                <label className="block text-xs font-semibold text-neutral-600">
                  Usar una plantilla
                  <select value="" onChange={(e) => useTemplate(e.target.value)} className={inputClass + " mt-1 font-normal"}>
                    <option value="">Elegir… (reemplaza el texto de abajo)</option>
                    {ownTemplates.length > 0 && (
                      <optgroup label="Mis plantillas">
                        {ownTemplates.map((t) => (
                          <option key={t.id} value={`own:${t.id}`}>
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Ejemplos">
                      {STARTER_TEMPLATES.map((t) => (
                        <option key={t.key} value={`starter:${t.key}`}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
                {form.channel === "EMAIL" && (
                  <label className="block text-xs font-semibold text-neutral-600">
                    Asunto
                    <input value={form.subject} onChange={(e) => set({ subject: e.target.value })} maxLength={SUBJECT_MAX} className={inputClass + " mt-1 font-normal"} />
                  </label>
                )}
                <div>
                  <label className="block text-xs font-semibold text-neutral-600">
                    Mensaje
                    <textarea ref={bodyRef} value={form.body} onChange={(e) => set({ body: e.target.value })} maxLength={BODY_MAX} rows={8} className={inputClass + " mt-1 font-normal"} />
                  </label>
                  <VariableChips hasOffer={hasOffer} onInsert={insertVariable} />
                  <p className="mt-1 text-xs text-neutral-500">{form.body.length}/{BODY_MAX} letras. El mensaje es texto plano.</p>
                </div>
                <IssueList issues={issues.filter((i) => i.area === "content")} />
              </div>
              <PhonePreview
                channel={form.channel}
                subject={form.channel === "EMAIL" ? form.subject : ""}
                body={form.body}
                offer={{ offerType: content.offerType, offerValue: content.offerValue, offerValidDays: content.offerValidDays }}
                context={data.context}
                campaignId={form.id ?? null}
              />
            </div>
          )}
        </fieldset>

        {step === 4 && (
          <>
            {readOnly && form.id && (
              <div className="mb-5">
                <ResultsPanel campaignId={form.id} />
              </div>
            )}
            <ReviewPanel
              review={review}
              loading={reviewing}
              context={data.context}
              live={!readOnly}
              segmentName={data.segments.find((s) => s.id === form.segmentId)?.name ?? review?.campaign.segmentName ?? null}
              excludedNames={form.excludeSegmentIds.map((id) => data.segments.find((s) => s.id === id)?.name ?? "(ya no existe)")}
              onConfirmed={() => {
                onChanged();
                onClose();
              }}
            />
          </>
        )}

        {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-4">
          <div className="text-xs text-neutral-500">{savedAt && !readOnly ? `Borrador guardado a las ${savedAt}.` : ""}</div>
          <div className="flex flex-wrap gap-2">
            {step > 0 && (
              <button type="button" onClick={() => void goTo(step - 1)} disabled={saving} className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 hover:bg-neutral-50">
                Atrás
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={async () => {
                  if (await save()) onClose();
                }}
                disabled={saving}
                className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >
                {saving ? "Guardando..." : "Guardar borrador y salir"}
              </button>
            )}
            {step < 4 && (
              <button type="button" onClick={() => void goTo(step + 1)} disabled={saving} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50">
                {step === 3 ? "Guardar y revisar" : "Siguiente"}
              </button>
            )}
            {step === 4 && (
              <button type="button" onClick={onClose} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700">
                Cerrar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// --- Revisión final -----------------------------------------------------------------------------------------

const AREAS: { key: Issue["area"]; label: string }[] = [
  { key: "channel", label: "Canal" },
  { key: "audience", label: "Audiencia" },
  { key: "content", label: "Mensaje" },
  { key: "offer", label: "Oferta" },
  { key: "budget", label: "Presupuesto" },
  { key: "schedule", label: "Programación" },
];

function dot(issues: Issue[]): { color: string; label: string } {
  if (issues.some((i) => i.level === "error")) return { color: "bg-red-500", label: "Hay que resolver" };
  if (issues.some((i) => i.level === "warning")) return { color: "bg-amber-500", label: "Revisar" };
  if (issues.length > 0) return { color: "bg-neutral-400", label: "Información" };
  return { color: "bg-emerald-500", label: "Todo bien" };
}

function ReviewPanel({
  review,
  loading,
  context,
  live,
  segmentName,
  excludedNames,
  onConfirmed,
}: {
  review: CampaignReviewDTO | null;
  loading: boolean;
  context: CampaignsListDTO["context"];
  // true = es un borrador: se muestran los semáforos y la audiencia con los datos de ahora. Si ya
  // se confirmó, esos números cambiaron de dueño (son los congelados) y salen en "Resultados".
  live: boolean;
  segmentName: string | null;
  excludedNames: string[];
  onConfirmed: () => void;
}) {
  if (loading || !review) return <p className="text-sm text-neutral-500">Calculando la revisión con tus datos reales...</p>;

  const c = review.campaign;
  const offer = describeOffer(c);
  const a = review.audience;
  const reasons = a ? (Object.entries(a.reasons) as [ExclusionReason, number][]).filter(([, n]) => n > 0) : [];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="flex flex-col gap-5">
        {live && (
        <section className="rounded-2xl border border-neutral-200 p-4">
          <p className="text-sm font-bold text-navy-900">Estado de la campaña</p>
          <ul className="mt-2 flex flex-col gap-2">
            {AREAS.map(({ key, label }) => {
              const list = review.issues.filter((i) => i.area === key);
              const d = dot(list);
              return (
                <li key={key} className="text-sm">
                  <div className="flex items-center gap-2">
                    <span className={"h-2.5 w-2.5 rounded-full " + d.color} />
                    <span className="font-semibold text-neutral-800">{label}</span>
                    <span className="text-xs text-neutral-500">{d.label}</span>
                  </div>
                  {list.map((i, k) => (
                    <p key={k} className="ml-4 mt-0.5 text-neutral-600">
                      {i.message}
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
        )}

        {live && (
        <section className="rounded-2xl border border-neutral-200 p-4">
          <p className="text-sm font-bold text-navy-900">A quiénes llegaría</p>
          {!a ? (
            <p className="mt-2 text-sm text-neutral-600">Todavía no hay una audiencia válida elegida.</p>
          ) : (
            <>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-neutral-50 p-3">
                  <p className="text-2xl font-bold text-navy-900">{a.matched.toLocaleString("es-AR")}</p>
                  <p className="text-xs text-neutral-600">cumplen la audiencia{segmentName ? ` “${segmentName}”` : ""}</p>
                </div>
                <div className="rounded-xl bg-emerald-50 p-3">
                  <p className="text-2xl font-bold text-emerald-800">{a.eligible.toLocaleString("es-AR")}</p>
                  <p className="text-xs text-emerald-800">pueden recibirla por {CONSENT_CHANNEL_LABELS[c.channel].toLowerCase()}</p>
                </div>
                <div className="rounded-xl bg-neutral-50 p-3">
                  <p className="text-2xl font-bold text-navy-900">{a.removedByExclusion.toLocaleString("es-AR")}</p>
                  <p className="text-xs text-neutral-600">sacados por audiencias excluidas{excludedNames.length ? ` (${excludedNames.join(", ")})` : ""}</p>
                </div>
              </div>

              {reasons.length > 0 && (
                <div className="mt-3 text-sm text-neutral-700">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Quedan afuera ({a.matched - a.eligible})</p>
                  <ul className="mt-1 space-y-0.5">
                    {reasons.map(([reason, n]) => (
                      <li key={reason}>
                        {n} · {EXCLUSION_LABELS[reason]}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {a.sample.length > 0 && (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500">
                        <th className="py-1.5 pr-3 font-medium">Cliente</th>
                        <th className="py-1.5 pr-3 text-right font-medium">Gastó</th>
                        <th className="py-1.5 font-medium">¿Recibiría?</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.sample.map((s) => (
                        <tr key={s.id} className="border-b border-neutral-100 last:border-0">
                          <td className="py-1.5 pr-3 font-medium text-neutral-900">{s.name}</td>
                          <td className="py-1.5 pr-3 text-right text-neutral-700">{formatCurrency(s.totalSpent)}</td>
                          <td className="py-1.5 text-xs">
                            {s.eligible ? (
                              <span className="font-semibold text-emerald-700">Sí</span>
                            ) : (
                              <span className="text-neutral-500">{s.reason ? EXCLUSION_LABELS[s.reason] : ""}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {a.matched > a.limit && (
                    <p className="mt-2 text-xs text-neutral-500">Mostrando los primeros {a.limit} de {a.matched.toLocaleString("es-AR")}.</p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
        )}

        <section className="rounded-2xl border border-neutral-200 p-4 text-sm text-neutral-700">
          <p className="text-sm font-bold text-navy-900">Resumen</p>
          <ul className="mt-2 space-y-1">
            <li>Objetivo: {GOAL_LABELS[c.goal]}.</li>
            <li>Canal: {CONSENT_CHANNEL_LABELS[c.channel]}{review.channelConnected ? "." : c.channel === "EMAIL" ? " (próximamente)." : " (pendiente de conexión)."}</li>
            <li>
              Oferta:{" "}
              {offer
                ? `${offer} de descuento, ${c.offerValidDays} días de vigencia${c.offerMinPurchase ? `, compra mínima ${formatCurrency(c.offerMinPurchase)}` : ""}.`
                : "sin oferta."}
            </li>
            {review.budget.cap !== null && <li>Presupuesto: {formatCurrency(review.budget.cap)} en descuentos.</li>}
            {review.budget.worstCase !== null && (
              <li>Costo máximo en descuentos si todos los destinatarios lo usan: {formatCurrency(review.budget.worstCase)}.</li>
            )}
            <li>Costo de mensajería: sin definir (el proveedor todavía no informa costos).</li>
          </ul>
        </section>

        {live && <SendBox review={review} onConfirmed={onConfirmed} />}
      </div>

      <PhonePreview
        channel={c.channel}
        subject={c.subject ?? ""}
        body={c.body}
        offer={c}
        context={context}
        campaignId={c.id}
      />
    </div>
  );
}

export type { Form as WizardForm };

// Confirmar y enviar. Solo se habilita si hay un canal conectado y no queda nada por resolver; si no,
// el botón queda apagado y dice por qué. Confirmar fija a los destinatarios y NO se puede deshacer
// (lo ya enviado no vuelve): por eso pide una confirmación explícita.
function SendBox({ review, onConfirmed }: { review: CampaignReviewDTO; onConfirmed: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cuándo sale: ya, o programado para un día (por la mañana).
  const [when, setWhen] = useState<"now" | "day">("now");
  const [date, setDate] = useState(arDateInDays(1));
  const eligible = review.audience?.eligible ?? 0;

  if (!review.canSend) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
        <button type="button" disabled className="cursor-not-allowed rounded-lg bg-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600">
          Confirmar y enviar
        </button>
        <p className="mt-2 text-sm text-amber-900">{review.sendBlockedReason}</p>
        <p className="mt-1 text-xs text-amber-800">Mientras tanto la campaña queda guardada como borrador y podés seguir ajustándola.</p>
      </section>
    );
  }

  async function confirm() {
    setSending(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/marketing/campaigns/${review.campaign.id}/confirm`, {
        method: "POST",
        body: JSON.stringify(when === "day" ? { date } : {}),
      });
      onConfirmed();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
      <fieldset className="mb-3 flex flex-col gap-2 text-sm text-emerald-900">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-800">¿Cuándo sale?</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="when" checked={when === "now"} onChange={() => setWhen("now")} />
          Ahora, apenas confirmás
        </label>
        <label className="flex flex-wrap items-center gap-2">
          <input type="radio" name="when" checked={when === "day"} onChange={() => setWhen("day")} />
          Programar para el día
          <input
            type="date"
            value={date}
            min={arDateInDays(1)}
            max={arDateInDays(MAX_SCHEDULE_DAYS_UI)}
            onChange={(e) => {
              setDate(e.target.value);
              setWhen("day");
            }}
            className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-sm"
          />
          <span className="text-xs text-emerald-800">(sale por la mañana, desde las 08:00)</span>
        </label>
        <p className="text-xs text-emerald-800">
          Hay un tope diario de envíos en todo Blend: si la campaña no entra en un día, sigue sola al siguiente.
        </p>
      </fieldset>
      <label className="flex items-start gap-2 text-sm text-emerald-900">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
        <span>
          Entiendo que se va a enviar a {eligible.toLocaleString("es-AR")} clientes que aceptaron recibir promociones, que la
          lista queda fija y que no se puede deshacer lo que ya salió. Quien se dé de baja antes del envío no lo recibe.
        </span>
      </label>
      <button
        type="button"
        onClick={confirm}
        disabled={!agreed || sending || (when === "day" && !date)}
        className="mt-3 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
      >
        {sending ? "Confirmando..." : when === "day" ? "Confirmar y programar" : "Confirmar y enviar"}
      </button>
      {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
