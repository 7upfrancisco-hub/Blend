"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { downscaleImage, uploadImage } from "@/lib/image";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";
import { STOREFRONT_FONT_OPTIONS, findStorefrontFont, googleFontsPreviewHref } from "@/lib/storefront-fonts";
import { DEFAULT_THEME_COLOR, isValidHex } from "@/lib/theme-color";
import {
  CLUB_CHARACTER_DIM,
  CLUB_GALLERY_DIM,
  CLUB_LIMITS,
  CLUB_TITLE_MAX,
  CLUB_TONES,
  CLUB_TONE_LABELS,
  DEFAULT_BENEFIT_ITEMS,
  DEFAULT_DARK,
  DEFAULT_LIGHT,
  clubToneColors,
  type ClubContent,
  type ClubSettingsDTO,
  type ClubTone,
} from "@/lib/club-shared";

// Club (integración paga): la página de marca del local, /[slug]/club. Acá el local arma su landing de
// Inicio: portada, introducción, línea de tiempo, fotos, beneficios, cierre, personajes y estilo. Lo que el
// cliente ve de sus coins, premios y compras sale solo de Fidelización: no se carga nada a mano.

interface ClubAdminDTO extends ClubSettingsDTO {
  loyaltyActive: boolean;
  slug: string | null;
  brandColor: string | null;
  // Imágenes del pie de la carta (Personalización): se usan de personajes si no se carga ninguno.
  footerCharacters: string[];
}

type Patch = (fn: (c: ClubContent) => ClubContent) => void;

const inputCls = "mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none";
const labelCls = "block text-sm font-medium text-neutral-700";
const cardCls = "rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm";
const smallBtn = "rounded border border-neutral-300 px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-30";

function move<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const j = index + delta;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}

function Card({ title, hint, children, aside }: { title: string; hint?: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className={cardCls}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-bold text-navy-900">{title}</h3>
          {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
        </div>
        {aside}
      </div>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={"relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition " + (checked ? "bg-brand-600" : "bg-neutral-300")}
    >
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " + (checked ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

function Field({ label, value, onChange, max, multiline = false, placeholder }: { label: string; value: string; onChange: (v: string) => void; max: number; multiline?: boolean; placeholder?: string }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {multiline ? (
        <textarea value={value} maxLength={max} rows={5} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />
      ) : (
        <input value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />
      )}
      {multiline && <p className="mt-1 text-right text-xs text-neutral-400">{value.length}/{max}</p>}
    </div>
  );
}

function ToneSelect({ value, onChange }: { value: ClubTone; onChange: (v: ClubTone) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-neutral-500">
      Fondo
      <select value={value} onChange={(e) => onChange(e.target.value as ClubTone)} className="rounded-lg border border-neutral-300 px-2 py-1 text-sm text-neutral-700">
        {CLUB_TONES.map((t) => (
          <option key={t} value={t}>
            {CLUB_TONE_LABELS[t]}
          </option>
        ))}
      </select>
    </label>
  );
}

// Imagen con vista previa: sube (achicada) y devuelve la dirección. `contain` para recursos con transparencia.
function ImageField({ label, value, onChange, dim, aspect = "aspect-[4/3]", contain = false, onError }: { label?: string; value: string; onChange: (url: string) => void; dim: number; aspect?: string; contain?: boolean; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    onError(null);
    setBusy(true);
    try {
      onChange(await uploadImage(await downscaleImage(file, dim), file.name));
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {label && <label className={labelCls}>{label}</label>}
      <div className="mt-1 flex items-center gap-3">
        <div className={"w-28 shrink-0 overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100 " + aspect}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {value ? <img src={value} alt="" className={"h-full w-full " + (contain ? "object-contain" : "object-cover")} /> : <span className="flex h-full items-center justify-center text-[11px] text-neutral-400">Sin foto</span>}
        </div>
        <div className="flex flex-col items-start gap-1">
          <label className={"cursor-pointer rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " + (busy ? "pointer-events-none opacity-60" : "")}>
            <input type="file" accept="image/*" onChange={pick} className="hidden" />
            {busy ? "Subiendo..." : value ? "Cambiar" : "Subir foto"}
          </label>
          {value && (
            <button type="button" onClick={() => onChange("")} className="text-xs font-medium text-red-600 hover:underline">
              Quitar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ListHeader({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (d: -1 | 1) => void; onRemove: () => void; label: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label} {index + 1}
      </span>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Subir" className={smallBtn}>
          ↑
        </button>
        <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label="Bajar" className={smallBtn}>
          ↓
        </button>
        <button type="button" onClick={onRemove} className="ml-2 text-xs font-medium text-red-600 hover:underline">
          Quitar
        </button>
      </div>
    </div>
  );
}

const SECTION_NAMES: { key: "intro" | "timeline" | "moments" | "benefits" | "closing"; label: string }[] = [
  { key: "intro", label: "Introducción" },
  { key: "timeline", label: "Línea de tiempo" },
  { key: "moments", label: "Fotos" },
  { key: "benefits", label: "Beneficios" },
  { key: "closing", label: "Cierre" },
];

export default function ClubClient() {
  const [data, setData] = useState<ClubAdminDTO | null>(null);
  // false = el local no tiene la integración del Club activa.
  const [available, setAvailable] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState<ClubContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState(false);

  useEffect(() => {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then(async (d) => {
        if (d.items.find((i) => i.key === "club")?.status !== "ACTIVE") {
          setAvailable(false);
          return;
        }
        const club = await apiFetch<ClubAdminDTO>("/api/admin/club");
        setData(club);
        setAvailable(true);
        setEnabled(club.enabled);
        setTitle(club.title);
        setContent(club.content);
      })
      .catch((err: ApiError) => {
        setAvailable(false);
        setError(err.message);
      });
  }, []);

  // Cualquier cambio deja pendiente el guardado; avisa si se intenta salir sin guardar.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const patch: Patch = (fn) => {
    setContent((c) => (c ? fn(c) : c));
    setDirty(true);
    setSavedAt(false);
  };

  async function save() {
    if (!content) return;
    setSaving(true);
    setError(null);
    try {
      const result = await apiFetch<ClubSettingsDTO>("/api/admin/club", {
        method: "PUT",
        body: JSON.stringify({ enabled, title, content }),
      });
      setEnabled(result.enabled);
      setTitle(result.title);
      setContent(result.content);
      setDirty(false);
      setSavedAt(true);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  if (available === null) {
    return (
      <div className="max-w-3xl">
        <h2 className="mb-1 text-2xl font-bold text-navy-900">Club</h2>
        {error ? <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : <p className="text-neutral-500">Cargando...</p>}
      </div>
    );
  }

  if (!available || !content || !data) {
    return (
      <div className="max-w-3xl">
        <h2 className="mb-1 text-2xl font-bold text-navy-900">Club</h2>
        {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        <div className={cardCls}>
          <p className="text-sm text-neutral-700">Tu local no tiene activa la integración del Club. Podés pedirla desde Integraciones.</p>
          <Link href="/admin/integraciones" className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700">
            Ir a Integraciones
          </Link>
        </div>
      </div>
    );
  }

  const L = CLUB_LIMITS;
  const brand = isValidHex(content.style.accentColor) ? content.style.accentColor : isValidHex(data.brandColor) ? data.brandColor : DEFAULT_THEME_COLOR;
  const colors = clubToneColors(content.style, isValidHex(data.brandColor) ? data.brandColor : DEFAULT_THEME_COLOR);
  const headingFont = content.style.headingFont ? findStorefrontFont(content.style.headingFont) : null;
  const sectionOn = (key: (typeof SECTION_NAMES)[number]["key"]) => {
    if (key === "intro") return !!(content.intro.headline || content.intro.text || content.intro.eyebrow || content.intro.imageUrl);
    if (key === "timeline") return content.timeline.items.length > 0;
    if (key === "moments") return content.moments.items.length > 0;
    return content[key].enabled;
  };
  const setError2 = (m: string | null) => setError(m);

  return (
    <div className="max-w-3xl pb-28">
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Club</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Armá la página de tu marca dentro de tu carta. Los clientes entran desde su barra de coins: ven tu historia y,
        si se identifican, sus coins, sus premios y sus compras. La carta sigue abriendo directo.
      </p>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!data.loyaltyActive && (
        <p className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          El Club necesita la integración de Fidelización activa. Mientras no lo esté, tus clientes no ven el Club.
        </p>
      )}

      <div className="flex flex-col gap-5">
        <Card
          title="Mostrar el Club en mi carta"
          hint="Prendido, la barra de coins de tu carta lleva al Club. Apagado, abre el “Mis beneficios” de siempre."
          aside={<Switch checked={enabled} onChange={(v) => { setEnabled(v); setDirty(true); setSavedAt(false); }} label="Mostrar el Club en la carta" />}
        >
          {data.slug && (
            <p className="text-xs text-neutral-500">
              Dirección del Club:{" "}
              <Link href={`/${data.slug}/club`} target="_blank" className="font-medium text-brand-700 hover:underline">
                /{data.slug}/club
              </Link>{" "}
              (guardá antes de mirarla)
            </p>
          )}
          <div>
            <p className={labelCls}>Orden y colores de la página</p>
            <div className="mt-2 flex overflow-hidden rounded-lg border border-neutral-200 text-[11px] font-semibold">
              <span className="flex-1 bg-neutral-800 px-2 py-2 text-center text-white">Portada</span>
              {SECTION_NAMES.map((s) => {
                const tone = content[s.key].tone;
                const c = colors[tone];
                return (
                  <span key={s.key} style={{ backgroundColor: c.bg, color: c.fg, opacity: sectionOn(s.key) ? 1 : 0.3 }} className="flex-1 px-1 py-2 text-center">
                    {s.label}
                  </span>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-neutral-400">Las secciones vacías o apagadas no se muestran.</p>
          </div>
        </Card>

        <Card title="Portada" hint="La imagen de portada es la de Personalización (el banner de tu carta). Acá van el título y la bajada que se muestran encima.">
          <div>
            <label className={labelCls}>Título del Club</label>
            <input value={title} maxLength={CLUB_TITLE_MAX} onChange={(e) => { setTitle(e.target.value); setDirty(true); setSavedAt(false); }} placeholder="Ej.: Club Rowly’s" className={inputCls} />
          </div>
          <Field label="Bajada" value={content.tagline} max={L.tagline} placeholder="Ej.: Pedí, sumá y ganá" onChange={(v) => patch((c) => ({ ...c, tagline: v }))} />
        </Card>

        <Card title="Introducción" hint="El primer bloque debajo de la portada: un título grande, un texto breve y una foto." aside={<ToneSelect value={content.intro.tone} onChange={(v) => patch((c) => ({ ...c, intro: { ...c.intro, tone: v } }))} />}>
          <Field label="Pretítulo (opcional)" value={content.intro.eyebrow} max={L.eyebrow} placeholder="Ej.: Desde 2019" onChange={(v) => patch((c) => ({ ...c, intro: { ...c.intro, eyebrow: v } }))} />
          <Field label="Título grande" value={content.intro.headline} max={L.headline} placeholder="Ej.: Hecho a fuego, servido con ganas" onChange={(v) => patch((c) => ({ ...c, intro: { ...c.intro, headline: v } }))} />
          <Field label="Texto" value={content.intro.text} max={L.text} multiline placeholder="Contá en pocas líneas quiénes son." onChange={(v) => patch((c) => ({ ...c, intro: { ...c.intro, text: v } }))} />
          <ImageField label="Foto (opcional)" value={content.intro.imageUrl} dim={CLUB_GALLERY_DIM} aspect="aspect-[4/5]" onChange={(u) => patch((c) => ({ ...c, intro: { ...c.intro, imageUrl: u } }))} onError={setError2} />
        </Card>

        <Card
          title="Línea de tiempo"
          hint={`Los hitos de la historia del negocio, del más viejo al más nuevo. Hasta ${L.timelineItems}. Sin hitos, la sección no se muestra.`}
          aside={<ToneSelect value={content.timeline.tone} onChange={(v) => patch((c) => ({ ...c, timeline: { ...c.timeline, tone: v } }))} />}
        >
          <Field label="Título de la sección" value={content.timeline.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, timeline: { ...c.timeline, title: v } }))} />
          {content.timeline.items.map((it, i) => (
            <div key={i} className="rounded-xl border border-neutral-200 p-4">
              <ListHeader index={i} count={content.timeline.items.length} label="Hito" onMove={(d) => patch((c) => ({ ...c, timeline: { ...c.timeline, items: move(c.timeline.items, i, d) } }))} onRemove={() => patch((c) => ({ ...c, timeline: { ...c.timeline, items: c.timeline.items.filter((_, j) => j !== i) } }))} />
              <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
                <Field label="Año o fecha" value={it.year} max={L.year} placeholder="2019" onChange={(v) => patch((c) => ({ ...c, timeline: { ...c.timeline, items: c.timeline.items.map((x, j) => (j === i ? { ...x, year: v } : x)) } }))} />
                <Field label="Título" value={it.title} max={L.itemTitle} placeholder="Abrimos las puertas" onChange={(v) => patch((c) => ({ ...c, timeline: { ...c.timeline, items: c.timeline.items.map((x, j) => (j === i ? { ...x, title: v } : x)) } }))} />
              </div>
              <div className="mt-3 flex flex-col gap-3">
                <Field label="Descripción" value={it.text} max={L.itemText} multiline onChange={(v) => patch((c) => ({ ...c, timeline: { ...c.timeline, items: c.timeline.items.map((x, j) => (j === i ? { ...x, text: v } : x)) } }))} />
                <ImageField label="Foto (opcional)" value={it.imageUrl} dim={CLUB_GALLERY_DIM} onChange={(u) => patch((c) => ({ ...c, timeline: { ...c.timeline, items: c.timeline.items.map((x, j) => (j === i ? { ...x, imageUrl: u } : x)) } }))} onError={setError2} />
              </div>
            </div>
          ))}
          {content.timeline.items.length < L.timelineItems && (
            <button type="button" onClick={() => patch((c) => ({ ...c, timeline: { ...c.timeline, items: [...c.timeline.items, { year: "", title: "", text: "", imageUrl: "" }] } }))} className="w-fit rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
              + Agregar hito
            </button>
          )}
        </Card>

        <Card
          title="Fotos protagonistas"
          hint={`Fotos grandes de tus productos, tu local y tu equipo, con un epígrafe corto. Hasta ${L.moments}.`}
          aside={<ToneSelect value={content.moments.tone} onChange={(v) => patch((c) => ({ ...c, moments: { ...c.moments, tone: v } }))} />}
        >
          <Field label="Título de la sección (opcional)" value={content.moments.title} max={L.headline} placeholder="Ej.: Así se vive Rowly’s" onChange={(v) => patch((c) => ({ ...c, moments: { ...c.moments, title: v } }))} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {content.moments.items.map((m, i) => (
              <div key={i} className="rounded-xl border border-neutral-200 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.imageUrl} alt="" className="aspect-[4/5] w-full rounded-lg object-cover" />
                <input value={m.caption} maxLength={L.caption} placeholder="Epígrafe" onChange={(e) => patch((c) => ({ ...c, moments: { ...c.moments, items: c.moments.items.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) } }))} className="mt-2 w-full rounded-lg border border-neutral-300 px-2 py-1 text-xs focus:border-brand-600 focus:outline-none" />
                <div className="mt-1 flex items-center justify-between">
                  <div className="flex gap-1">
                    <button type="button" onClick={() => patch((c) => ({ ...c, moments: { ...c.moments, items: move(c.moments.items, i, -1) } }))} disabled={i === 0} aria-label="Mover antes" className={smallBtn}>
                      ←
                    </button>
                    <button type="button" onClick={() => patch((c) => ({ ...c, moments: { ...c.moments, items: move(c.moments.items, i, 1) } }))} disabled={i === content.moments.items.length - 1} aria-label="Mover después" className={smallBtn}>
                      →
                    </button>
                  </div>
                  <button type="button" onClick={() => patch((c) => ({ ...c, moments: { ...c.moments, items: c.moments.items.filter((_, j) => j !== i) } }))} className="text-xs font-medium text-red-600 hover:underline">
                    Quitar
                  </button>
                </div>
              </div>
            ))}
          </div>
          {content.moments.items.length < L.moments && (
            <MultiUpload max={L.moments - content.moments.items.length} dim={CLUB_GALLERY_DIM} label="+ Agregar fotos" onUploaded={(urls) => patch((c) => ({ ...c, moments: { ...c.moments, items: [...c.moments.items, ...urls.map((imageUrl) => ({ imageUrl, caption: "" }))].slice(0, L.moments) } }))} onError={setError2} />
          )}
        </Card>

        <Card
          title="Beneficios"
          hint="Conecta con Mis coins y Mis premios. Se muestran además los programas de Fidelización activos y dos botones que llevan a esas secciones."
          aside={<div className="flex items-center gap-3"><ToneSelect value={content.benefits.tone} onChange={(v) => patch((c) => ({ ...c, benefits: { ...c.benefits, tone: v } }))} /><Switch checked={content.benefits.enabled} onChange={(v) => patch((c) => ({ ...c, benefits: { ...c.benefits, enabled: v } }))} label="Mostrar la sección de beneficios" /></div>}
        >
          <Field label="Título" value={content.benefits.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, benefits: { ...c.benefits, title: v } }))} />
          <Field label="Texto" value={content.benefits.text} max={L.text} multiline onChange={(v) => patch((c) => ({ ...c, benefits: { ...c.benefits, text: v } }))} />
          {content.benefits.items.map((b, i) => (
            <div key={i} className="rounded-xl border border-neutral-200 p-4">
              <ListHeader index={i} count={content.benefits.items.length} label="Beneficio" onMove={(d) => patch((c) => ({ ...c, benefits: { ...c.benefits, items: move(c.benefits.items, i, d) } }))} onRemove={() => patch((c) => ({ ...c, benefits: { ...c.benefits, items: c.benefits.items.filter((_, j) => j !== i) } }))} />
              <Field label="Título" value={b.title} max={L.itemTitle} onChange={(v) => patch((c) => ({ ...c, benefits: { ...c.benefits, items: c.benefits.items.map((x, j) => (j === i ? { ...x, title: v } : x)) } }))} />
              <div className="mt-3">
                <Field label="Descripción" value={b.text} max={L.itemText} multiline onChange={(v) => patch((c) => ({ ...c, benefits: { ...c.benefits, items: c.benefits.items.map((x, j) => (j === i ? { ...x, text: v } : x)) } }))} />
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-3">
            {content.benefits.items.length < L.benefitItems && (
              <button type="button" onClick={() => patch((c) => ({ ...c, benefits: { ...c.benefits, items: [...c.benefits.items, { title: "", text: "" }] } }))} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
                + Agregar beneficio
              </button>
            )}
            <button type="button" onClick={() => patch((c) => ({ ...c, benefits: { ...c.benefits, items: DEFAULT_BENEFIT_ITEMS.map((x) => ({ ...x })) } }))} className="text-xs font-medium text-neutral-500 underline">
              Volver a los textos sugeridos
            </button>
          </div>
        </Card>

        <Card
          title="Cierre"
          hint="La última sección: una invitación a volver a pedir."
          aside={<div className="flex items-center gap-3"><ToneSelect value={content.closing.tone} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, tone: v } }))} /><Switch checked={content.closing.enabled} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, enabled: v } }))} label="Mostrar el cierre" /></div>}
        >
          <Field label="Título" value={content.closing.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, title: v } }))} />
          <Field label="Texto (opcional)" value={content.closing.text} max={L.itemText} multiline onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, text: v } }))} />
          <Field label="Texto del botón" value={content.closing.buttonLabel} max={L.buttonLabel} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, buttonLabel: v } }))} />
        </Card>

        <Card title="Personajes y recursos decorativos" hint={`Imágenes de tu marca con fondo transparente (PNG o WebP) que decoran las secciones y flotan suavemente. Hasta ${L.characters}. Si no cargás ninguna, se usan las imágenes del pie de tu carta.`}>
          <div className="flex flex-wrap gap-3">
            {content.characters.map((u, i) => (
              <div key={i} className="w-28 rounded-xl border border-neutral-200 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt="" className="aspect-square w-full rounded-lg bg-neutral-100 object-contain" />
                <div className="mt-1 flex items-center justify-between">
                  <button type="button" onClick={() => patch((c) => ({ ...c, characters: move(c.characters, i, -1) }))} disabled={i === 0} aria-label="Mover antes" className={smallBtn}>
                    ←
                  </button>
                  <button type="button" onClick={() => patch((c) => ({ ...c, characters: c.characters.filter((_, j) => j !== i) }))} className="text-xs font-medium text-red-600 hover:underline">
                    Quitar
                  </button>
                </div>
              </div>
            ))}
          </div>
          {content.characters.length === 0 && data.footerCharacters.length > 0 && (
            <div className="flex items-center gap-3 rounded-lg bg-neutral-50 p-3">
              <div className="flex gap-2">
                {data.footerCharacters.map((u, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={u} alt="" className="h-14 w-14 rounded bg-white object-contain" />
                ))}
              </div>
              <p className="text-xs text-neutral-500">Ahora se usan estas, las del pie de tu carta.</p>
            </div>
          )}
          {content.characters.length < L.characters && (
            <MultiUpload max={L.characters - content.characters.length} dim={CLUB_CHARACTER_DIM} label="+ Agregar personajes" onUploaded={(urls) => patch((c) => ({ ...c, characters: [...c.characters, ...urls].slice(0, L.characters) }))} onError={setError2} />
          )}
        </Card>

        <Card title="Estilo" hint="Los colores y la tipografía de la landing. Por defecto usa el color de marca de Personalización, negro y blanco.">
          <div className="grid gap-4 sm:grid-cols-3">
            <ColorField label="Color de la marca" value={content.style.accentColor} fallback={isValidHex(data.brandColor) ? data.brandColor : DEFAULT_THEME_COLOR} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, accentColor: v } }))} />
            <ColorField label="Fondo oscuro" value={content.style.darkColor} fallback={DEFAULT_DARK} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, darkColor: v } }))} />
            <ColorField label="Fondo claro" value={content.style.lightColor} fallback={DEFAULT_LIGHT} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, lightColor: v } }))} />
          </div>
          <div>
            <label className={labelCls}>Tipografía de los títulos</label>
            <select value={content.style.headingFont} onChange={(e) => patch((c) => ({ ...c, style: { ...c.style, headingFont: e.target.value } }))} className={inputCls}>
              <option value="">La misma de la carta</option>
              {STOREFRONT_FONT_OPTIONS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label} — {f.description}
                </option>
              ))}
            </select>
            {headingFont && (
              <>
                {/* eslint-disable-next-line @next/next/no-page-custom-font */}
                <link rel="stylesheet" href={googleFontsPreviewHref(headingFont.key)} />
                <p style={{ fontFamily: `'${headingFont.googleFamily.replace(/\+/g, " ")}', sans-serif`, backgroundColor: colors.dark.bg, color: colors.dark.fg }} className="mt-2 rounded-lg px-4 py-3 text-2xl font-extrabold">
                  Hecho a fuego, <span style={{ color: brand }}>servido con ganas</span>
                </p>
              </>
            )}
          </div>
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <button type="button" onClick={save} disabled={saving || !dirty} className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50">
            {saving ? "Guardando..." : "Guardar"}
          </button>
          {dirty && !saving && <span className="text-sm text-amber-700">Tenés cambios sin guardar.</span>}
          {savedAt && !dirty && <span className="text-sm text-emerald-700">Guardado.</span>}
        </div>
      </div>
    </div>
  );
}

function ColorField({ label, value, fallback, onChange }: { label: string; value: string; fallback: string; onChange: (v: string) => void }) {
  const shown = isValidHex(value) ? value : fallback;
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="mt-1 flex items-center gap-2">
        <input type="color" value={shown} onChange={(e) => onChange(e.target.value)} className="h-10 w-12 cursor-pointer rounded border border-neutral-300 bg-white p-0.5" />
        <span className="text-xs text-neutral-500">{value ? shown.toUpperCase() : "Por defecto"}</span>
        {value && (
          <button type="button" onClick={() => onChange("")} className="text-xs font-medium text-neutral-500 underline">
            Restablecer
          </button>
        )}
      </div>
    </div>
  );
}

// Varias imágenes de una vez (las suma a la lista; el tope lo pone quien la usa).
function MultiUpload({ max, dim, label, onUploaded, onError }: { max: number; dim: number; label: string; onUploaded: (urls: string[]) => void; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, max);
    e.target.value = "";
    if (files.length === 0) return;
    onError(null);
    setBusy(true);
    try {
      const urls: string[] = [];
      for (const file of files) urls.push(await uploadImage(await downscaleImage(file, dim), file.name));
      onUploaded(urls);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <label className={"inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " + (busy ? "pointer-events-none opacity-60" : "")}>
      <input type="file" accept="image/*" multiple onChange={pick} className="hidden" />
      {busy ? "Subiendo..." : label}
    </label>
  );
}
