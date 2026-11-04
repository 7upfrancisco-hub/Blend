"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { upload } from "@vercel/blob/client";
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
  CLUB_VIDEO,
  CLUB_SECTION_LABELS,
  CLUB_TONES,
  CLUB_TONE_LABELS,
  clubParagraphs,
  DEFAULT_DARK,
  DEFAULT_LIGHT,
  clubToneColors,
  type ClubContent,
  type ClubSectionKey,
  type ClubSettingsDTO,
  type ClubTone,
} from "@/lib/club-shared";

// Club (integración paga): la página de marca del local, /[slug]/club. Acá el local arma el Inicio: portada,
// bienvenida, accesos, "¿Quiénes somos?", la historia en capítulos, el cierre, los personajes y el estilo, y mira
// cómo queda en celular y en computadora antes de publicar. Lo que el cliente ve de sus coins, premios y compras
// sale solo de Fidelización: no se carga nada a mano.

interface ClubAdminDTO extends ClubSettingsDTO {
  loyaltyActive: boolean;
  slug: string | null;
  brandColor: string | null;
  // Imágenes del pie de la carta (Personalización): se usan de personajes si no se carga ninguno.
  footerCharacters: string[];
}

type Patch = (fn: (c: ClubContent) => ClubContent) => void;

import {
  inputCls,
  labelCls,
  cardCls,
  smallBtn,
  addBtn,
  splitAbout,
  move,
  Card,
  Switch,
  Field,
  ToneSelect,
  ImageField,
  readVideoSeconds,
  VideoField,
  ListHeader,
  MultiUpload,
  ColorField,
} from "./club-ui";
import { FavoritesEditor, StatsCard, WorldEditor } from "./club-editors";

// Lo que mira el resumen de colores: el fondo de cada sección y si se muestra (apagada o vacía = no se ve).
const MAP: Record<ClubSectionKey, { tone: (c: ClubContent) => ClubTone; on: (c: ClubContent) => boolean }> = {
  welcome: { tone: (c) => c.welcome.tone, on: (c) => c.welcome.enabled && !!(c.welcome.headline || c.welcome.text || c.welcome.eyebrow) },
  access: { tone: (c) => c.access.tone, on: (c) => c.access.enabled },
  next: { tone: (c) => c.next.tone, on: (c) => c.next.enabled },
  favorites: { tone: (c) => c.favorites.tone, on: (c) => c.favorites.enabled && c.favorites.productIds.length > 0 },
  world: { tone: (c) => c.world.tone, on: (c) => c.world.enabled && !!(c.world.title || c.world.text || c.world.characters.length > 0 || c.world.news.length > 0 || c.world.photos.length > 0) },
  about: { tone: (c) => c.about.tone, on: (c) => c.about.enabled && !!(c.about.title || c.about.text || c.about.imageUrl) },
  closing: { tone: (c) => c.closing.tone, on: (c) => c.closing.enabled && !!(c.closing.title || c.closing.text || c.closing.imageUrl || c.closing.videoUrl) },
};

export default function ClubClient() {
  const [data, setData] = useState<ClubAdminDTO | null>(null);
  // false = el local no tiene la integración del Club activa.
  const [available, setAvailable] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState<ClubContent | null>(null);
  // Los dos párrafos de la presentación se editan por separado (y se guardan juntos, separados por una línea en blanco).
  const [aboutP, setAboutP] = useState<[string, string]>(["", ""]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [device, setDevice] = useState<"mobile" | "desktop">("mobile");
  const frameRef = useRef<HTMLIFrameElement>(null);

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
        setAboutP(splitAbout(club.content.about.text));
      })
      .catch((err: ApiError) => {
        setAvailable(false);
        setError(err.message);
      });
  }, []);

  // Avisa si se intenta salir con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Vista previa: le manda al marco lo que se está editando (guardado o no).
  function sendPreview() {
    if (!content) return;
    frameRef.current?.contentWindow?.postMessage({ type: "club-preview", title, content }, window.location.origin);
  }
  useEffect(() => {
    if (!previewOpen) return;
    const t = setTimeout(sendPreview, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, title, previewOpen, device]);
  useEffect(() => {
    if (!previewOpen) return;
    function onReady(e: MessageEvent) {
      if (e.origin === window.location.origin && e.data?.type === "club-preview-ready") sendPreview();
    }
    window.addEventListener("message", onReady);
    return () => window.removeEventListener("message", onReady);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewOpen, content, title]);

  const touch = () => {
    setDirty(true);
    setSavedAt(false);
  };
  const patch: Patch = (fn) => {
    setContent((c) => (c ? fn(c) : c));
    touch();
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
      setAboutP(splitAbout(result.content.about.text));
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
  const brandHex = isValidHex(data.brandColor) ? data.brandColor : DEFAULT_THEME_COLOR;
  const brand = isValidHex(content.style.accentColor) ? content.style.accentColor : brandHex;
  const colors = clubToneColors(content.style, brandHex);
  const headingFont = content.style.headingFont ? findStorefrontFont(content.style.headingFont) : null;
  const setError2 = (m: string | null) => setError(m);
  const hint = "El texto se muestra tal cual lo escribís: no hace falta usar símbolos como ## o **.";
  // Controles de una sección del Inicio: fondo, mostrar/ocultar y subir/bajar en el orden de la página.
  const controls = (key: ClubSectionKey, index: number) => {
    const name = CLUB_SECTION_LABELS[key];
    const section = content[key];
    const setSection = (change: Partial<{ tone: ClubTone; enabled: boolean }>) => patch((c) => ({ ...c, [key]: { ...c[key], ...change } }));
    return (
      <div className="flex flex-wrap items-center justify-end gap-3">
        <ToneSelect value={section.tone} onChange={(tone) => setSection({ tone })} />
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => patch((c) => ({ ...c, order: move(c.order, index, -1) }))} disabled={index === 0} aria-label={`Subir ${name}`} className={smallBtn}>
            ↑
          </button>
          <button type="button" onClick={() => patch((c) => ({ ...c, order: move(c.order, index, 1) }))} disabled={index === content.order.length - 1} aria-label={`Bajar ${name}`} className={smallBtn}>
            ↓
          </button>
        </div>
        <Switch checked={section.enabled} onChange={(enabled) => setSection({ enabled })} label={`Mostrar ${name}`} />
      </div>
    );
  };

  return (
    <div className="max-w-3xl pb-28">
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Club</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Armá el Inicio de tu Club: lo primero que ve el cliente es qué gana al ser parte; tu historia queda en una vista aparte. Los clientes entran
        desde su barra de coins y la carta sigue abriendo directo.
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
          aside={<Switch checked={enabled} onChange={(v) => { setEnabled(v); touch(); }} label="Mostrar el Club en la carta" />}
        >
          {data.slug && (
            <p className="text-xs text-neutral-500">
              Dirección del Club:{" "}
              <Link href={`/${data.slug}/club`} target="_blank" className="font-medium text-brand-700 hover:underline">
                /{data.slug}/club
              </Link>
            </p>
          )}
          <div>
            <p className={labelCls}>Orden y colores del Inicio</p>
            <div className="mt-2 flex overflow-hidden rounded-lg border border-neutral-200 text-[11px] font-semibold">
              <span className="flex-1 bg-neutral-800 px-2 py-2 text-center text-white">Banner</span>
              {content.order.map((key) => {
                const c = colors[MAP[key].tone(content)];
                return (
                  <span key={key} style={{ backgroundColor: c.bg, color: c.fg, opacity: MAP[key].on(content) ? 1 : 0.3 }} className="flex-1 px-1 py-2 text-center">
                    {CLUB_SECTION_LABELS[key]}
                  </span>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-neutral-400">
              Las secciones apagadas o vacías no se muestran. Cada una se prende, se apaga y se sube o baja desde su tarjeta, acá abajo. “Historia” es una vista aparte, a la que se llega desde Quiénes somos.
            </p>
          </div>
        </Card>

        <Card title="Banner" hint="La imagen del banner es la de Personalización (el banner de tu carta); no se repite más abajo. Acá van el título y la bajada que se muestran encima.">
          <div>
            <label className={labelCls}>Título del Club</label>
            <input value={title} maxLength={CLUB_TITLE_MAX} onChange={(e) => { setTitle(e.target.value); touch(); }} placeholder="Ej.: Club Rowly’s" className={inputCls} />
          </div>
          <Field label="Bajada" value={content.tagline} max={L.tagline} placeholder="Ej.: Pedí, sumá y ganá" onChange={(v) => patch((c) => ({ ...c, tagline: v }))} />
          <VideoField label="Video de fondo del banner (opcional)" value={content.banner.videoUrl} onChange={(u) => patch((c) => ({ ...c, banner: { ...c.banner, videoUrl: u } }))} onError={setError2} />
        </Card>

        {content.order.map((key, i) => (
          <Fragment key={key}>
            {key === "welcome" && (
              <Card title="Bienvenida al Club" hint="Qué gana el cliente al ser parte. Un título breve, una frase y un botón que lleva a los accesos. Se muestran también los programas de Fidelización activos." aside={controls("welcome", i)}>
                <Field label="Pretítulo (opcional)" value={content.welcome.eyebrow} max={L.eyebrow} onChange={(v) => patch((c) => ({ ...c, welcome: { ...c.welcome, eyebrow: v } }))} />
                <Field label="Título breve" value={content.welcome.headline} max={L.headline} placeholder="Bienvenido al Club" onChange={(v) => patch((c) => ({ ...c, welcome: { ...c.welcome, headline: v } }))} />
                <Field label="Frase de identidad" value={content.welcome.text} max={L.text} multiline rows={2} onChange={(v) => patch((c) => ({ ...c, welcome: { ...c.welcome, text: v } }))} />
                <Field label="Texto del botón" value={content.welcome.buttonLabel} max={L.buttonLabel} onChange={(v) => patch((c) => ({ ...c, welcome: { ...c.welcome, buttonLabel: v } }))} />
                <Field label="Cinta animada (opcional)" value={content.welcome.ribbon} max={L.ribbon} placeholder="Ej.: LET'S GET PULLED" onChange={(v) => patch((c) => ({ ...c, welcome: { ...c.welcome, ribbon: v } }))} />
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className={labelCls}>Personajes animados</p>
                    <p className="mt-0.5 text-xs text-neutral-500">Los personajes de tu marca (los de «Personajes y recursos decorativos») aparecen en la portada respirando y saltando de a ratos. Quienes pidieron menos movimiento los ven quietos.</p>
                  </div>
                  <Switch checked={content.welcome.animated} onChange={(v) => patch((c) => ({ ...c, welcome: { ...c.welcome, animated: v } }))} label="Personajes animados en la portada" />
                </div>
              </Card>
            )}
            {key === "access" && (
              <Card
                title="Accesos: Mis coins, Mis premios y Mis compras"
                hint="Tres tarjetas tocables que abren cada sección. Con sesión muestran un resumen; sin sesión, un candado y “Ingresá para ver”."
                aside={controls("access", i)}
              >
                <Field label="Título de la sección" value={content.access.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, access: { ...c.access, title: v } }))} />
              </Card>
            )}
            {key === "next" && (
              <Card
                title="Próximo beneficio"
                hint="La barra de avance del cliente con los personajes de tu marca esperando sobre su final: cuánto lleva, la meta, el porcentaje y cuánto le falta. Los números salen de Fidelización (no se cargan a mano); sin sesión o sin programas se muestra un aviso, no un objetivo inventado."
                aside={controls("next", i)}
              >
                <Field label="Título de la sección" value={content.next.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, next: { ...c.next, title: v } }))} />
                <ImageField
                  label="Personaje de la barra (opcional)"
                  value={content.next.characterUrl}
                  dim={CLUB_CHARACTER_DIM}
                  aspect="aspect-square"
                  contain
                  onChange={(u) => patch((c) => ({ ...c, next: { ...c.next, characterUrl: u } }))}
                  onError={setError2}
                />
                <p className="text-xs text-neutral-500">
                  Imagen original de tu marca, con fondo transparente (PNG o WebP) y sin redibujar. Si no cargás ninguna se usan hasta 3 de los personajes de la tarjeta de más abajo y, si tampoco hay, la barra va sola.
                </p>
              </Card>
            )}
            {key === "favorites" && (
              <Card
                title="Favoritos"
                hint="Un carrusel con los productos que elijas de tu carta: se ven con su foto, descripción y el precio de hoy, y cada uno abre ese producto para pedirlo. Si un producto se desactiva o se agota, deja de mostrarse solo."
                aside={controls("favorites", i)}
              >
                <Field label="Título de la sección" value={content.favorites.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, favorites: { ...c.favorites, title: v } }))} />
                <FavoritesEditor ids={content.favorites.productIds} onChange={(ids) => patch((c) => ({ ...c, favorites: { ...c.favorites, productIds: ids } }))} />
              </Card>
            )}
            {key === "world" && (
              <Card
                title="Mundo del local"
                hint="Los personajes de tu marca, las novedades que quieras publicar y fotos de tu local. Usá solo imágenes originales tuyas."
                aside={controls("world", i)}
              >
                <WorldEditor world={content.world} onChange={(fn) => patch((c) => ({ ...c, world: fn(c.world) }))} onError={setError2} />
              </Card>
            )}
            {key === "about" && (
              <Card
                title="¿Quiénes somos?"
                hint="Un bloque editorial corto con una foto real y un botón que abre tu historia (si cargaste capítulos, fotos o un texto en “Historia”)."
                aside={controls("about", i)}
              >
                <Field label="Pretítulo (opcional)" value={content.about.eyebrow} max={L.eyebrow} onChange={(v) => patch((c) => ({ ...c, about: { ...c.about, eyebrow: v } }))} />
                <Field label="Título" value={content.about.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, about: { ...c.about, title: v } }))} />
                <div className="flex flex-col gap-3">
                  <p className="text-xs text-neutral-500">Presentación: hasta {L.aboutParagraphs} párrafos cortos, {L.aboutParagraph} caracteres cada uno.</p>
                  {[0, 1].map((i) => (
                    <div key={i}>
                      <label className={labelCls}>{i === 0 ? "Párrafo 1" : "Párrafo 2 (opcional)"}</label>
                      <textarea
                        value={aboutP[i]}
                        maxLength={L.aboutParagraph}
                        rows={3}
                        placeholder={i === 0 ? "Quiénes son, en una o dos frases." : "Qué los hace distintos."}
                        onChange={(e) => {
                          const next: [string, string] = i === 0 ? [e.target.value, aboutP[1]] : [aboutP[0], e.target.value];
                          setAboutP(next);
                          patch((c) => ({ ...c, about: { ...c.about, text: next.map((p) => p.trim()).filter(Boolean).join("\n\n") } }));
                        }}
                        className={inputCls}
                      />
                      <p className={"mt-1 text-right text-xs " + (aboutP[i].length > L.aboutParagraph ? "text-red-600" : "text-neutral-400")}>
                        {aboutP[i].length}/{L.aboutParagraph}
                      </p>
                    </div>
                  ))}
                  {aboutP.some((p) => p.length > L.aboutParagraph) && (
                    <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Este texto es más largo que lo permitido. Acortalo a {L.aboutParagraph} caracteres por párrafo para poder guardar. En la página se muestran como máximo 2 párrafos.
                    </p>
            )}
                  <p className="text-xs text-neutral-400">{hint}</p>
                </div>
                <ImageField label="Foto" value={content.about.imageUrl} dim={CLUB_GALLERY_DIM} onChange={(u) => patch((c) => ({ ...c, about: { ...c.about, imageUrl: u } }))} onError={setError2} />
                {content.about.imageUrl && (
                  <Field label="Descripción de la foto (para quien no la ve)" value={content.about.imageAlt} max={L.alt} placeholder="Ej.: El equipo en la puerta del local" onChange={(v) => patch((c) => ({ ...c, about: { ...c.about, imageAlt: v } }))} />
                )}
                <Field label="Texto del botón" value={content.about.buttonLabel} max={L.buttonLabel} onChange={(v) => patch((c) => ({ ...c, about: { ...c.about, buttonLabel: v } }))} />
              </Card>
            )}
            {key === "closing" && (
              <Card
                title="Cierre de marca"
                hint="La última sección: una imagen del local o de tus productos y un mensaje. Con imagen, el texto va en blanco sobre la foto."
                aside={controls("closing", i)}
              >
                <Field label="Mensaje" value={content.closing.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, title: v } }))} />
                <Field label="Segunda línea (opcional)" value={content.closing.text} max={L.chapterText} multiline rows={2} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, text: v } }))} />
                <ImageField label="Imagen de fondo (opcional)" value={content.closing.imageUrl} dim={CLUB_GALLERY_DIM} onChange={(u) => patch((c) => ({ ...c, closing: { ...c.closing, imageUrl: u } }))} onError={setError2} />
                <VideoField label="Video de fondo (opcional)" value={content.closing.videoUrl} onChange={(u) => patch((c) => ({ ...c, closing: { ...c.closing, videoUrl: u } }))} onError={setError2} />
                <Field label="Texto del botón" value={content.closing.buttonLabel} max={L.buttonLabel} onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, buttonLabel: v } }))} />
                <Field label="Cinta animada (opcional)" value={content.closing.ribbon} max={L.ribbon} placeholder="Ej.: LET'S GET PULLED" onChange={(v) => patch((c) => ({ ...c, closing: { ...c.closing, ribbon: v } }))} />
              </Card>
            )}
          </Fragment>
        ))}

        <Card
          title="Historia (vista aparte)"
          hint={`Se abre con el botón de Quiénes somos y tiene un regreso claro al Inicio. Capítulos con foto, un titular grande y 1–2 líneas cada uno. Hasta ${L.chapters}.`}
          aside={<ToneSelect value={content.history.tone} onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, tone: v } }))} />}
        >
          <Field label="Título de la vista" value={content.history.title} max={L.headline} onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, title: v } }))} />
          <Field label="Bajada (opcional)" value={content.history.text} max={L.chapterText} multiline rows={2} onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, text: v } }))} />
          {content.history.chapters.map((it, i) => (
            <div key={i} className="rounded-xl border border-neutral-200 p-4">
              <ListHeader index={i} count={content.history.chapters.length} label="Capítulo" onMove={(d) => patch((c) => ({ ...c, history: { ...c.history, chapters: move(c.history.chapters, i, d) } }))} onRemove={() => patch((c) => ({ ...c, history: { ...c.history, chapters: c.history.chapters.filter((_, j) => j !== i) } }))} />
              <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
                <Field label="Etiqueta (opcional)" value={it.label} max={L.chapterLabel} placeholder="2019" onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, chapters: c.history.chapters.map((x, j) => (j === i ? { ...x, label: v } : x)) } }))} />
                <Field label="Titular" value={it.title} max={L.chapterTitle} placeholder="Empezamos en casa" onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, chapters: c.history.chapters.map((x, j) => (j === i ? { ...x, title: v } : x)) } }))} />
              </div>
              <div className="mt-3 flex flex-col gap-3">
                <Field label="Texto (1–2 líneas)" value={it.text} max={L.chapterText} multiline rows={2} onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, chapters: c.history.chapters.map((x, j) => (j === i ? { ...x, text: v } : x)) } }))} />
                <ImageField label="Foto" value={it.imageUrl} dim={CLUB_GALLERY_DIM} onChange={(u) => patch((c) => ({ ...c, history: { ...c.history, chapters: c.history.chapters.map((x, j) => (j === i ? { ...x, imageUrl: u } : x)) } }))} onError={setError2} />
                {it.imageUrl && <Field label="Descripción de la foto (para quien no la ve)" value={it.imageAlt} max={L.alt} onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, chapters: c.history.chapters.map((x, j) => (j === i ? { ...x, imageAlt: v } : x)) } }))} />}
              </div>
            </div>
          ))}
          {content.history.chapters.length < L.chapters && (
            <button type="button" onClick={() => patch((c) => ({ ...c, history: { ...c.history, chapters: [...c.history.chapters, { label: "", title: "", text: "", imageUrl: "", imageAlt: "" }] } }))} className={addBtn}>
              + Agregar capítulo
            </button>
          )}

          <div className="mt-2 border-t border-neutral-100 pt-4">
            <p className={labelCls}>Fotos sueltas (opcional)</p>
            <p className="mb-3 mt-1 text-xs text-neutral-500">Una tira de fotos con epígrafe al final de la historia. Hasta {L.moments}.</p>
            <Field label="Título de las fotos" value={content.history.momentsTitle} max={L.headline} placeholder="Así se vive" onChange={(v) => patch((c) => ({ ...c, history: { ...c.history, momentsTitle: v } }))} />
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {content.history.moments.map((m, i) => (
                <div key={i} className="rounded-xl border border-neutral-200 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.imageUrl} alt="" className="aspect-[4/5] w-full rounded-lg object-cover" />
                  <input value={m.caption} maxLength={L.caption} placeholder="Epígrafe" onChange={(e) => patch((c) => ({ ...c, history: { ...c.history, moments: c.history.moments.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) } }))} className="mt-2 w-full rounded-lg border border-neutral-300 px-2 py-1 text-xs focus:border-brand-600 focus:outline-none" />
                  <div className="mt-1 flex items-center justify-between">
                    <div className="flex gap-1">
                      <button type="button" onClick={() => patch((c) => ({ ...c, history: { ...c.history, moments: move(c.history.moments, i, -1) } }))} disabled={i === 0} aria-label="Mover antes" className={smallBtn}>
                        ←
                      </button>
                      <button type="button" onClick={() => patch((c) => ({ ...c, history: { ...c.history, moments: move(c.history.moments, i, 1) } }))} disabled={i === content.history.moments.length - 1} aria-label="Mover después" className={smallBtn}>
                        →
                      </button>
                    </div>
                    <button type="button" onClick={() => patch((c) => ({ ...c, history: { ...c.history, moments: c.history.moments.filter((_, j) => j !== i) } }))} className="text-xs font-medium text-red-600 hover:underline">
                      Quitar
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {content.history.moments.length < L.moments && (
              <div className="mt-3">
                <MultiUpload max={L.moments - content.history.moments.length} dim={CLUB_GALLERY_DIM} label="+ Agregar fotos" onUploaded={(urls) => patch((c) => ({ ...c, history: { ...c.history, moments: [...c.history.moments, ...urls.map((imageUrl) => ({ imageUrl, caption: "" }))].slice(0, L.moments) } }))} onError={setError2} />
              </div>
            )}
          </div>
        </Card>

        <Card title="Personajes y recursos decorativos" hint={`Imágenes originales de tu marca con fondo transparente (PNG o WebP), sin redibujar. Decoran las secciones y flotan suavemente. Hasta ${L.characters}. Si no cargás ninguna, se usan las imágenes del pie de tu carta.`}>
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

        <Card title="Uso del Club" hint="Qué hacen tus clientes en el Club en los últimos 30 días. Se cuenta cuántas veces se toca cada cosa; no se guarda quién fue.">
          <StatsCard />
        </Card>

        <Card title="Estilo" hint="Los colores y la tipografía del Club. Por defecto usa el color de marca de Personalización, negro y blanco.">
          <div className="grid gap-4 sm:grid-cols-2">
            <ColorField label="Color de la marca" value={content.style.accentColor} fallback={brandHex} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, accentColor: v } }))} />
            <ColorField label="Fondo oscuro" value={content.style.darkColor} fallback={DEFAULT_DARK} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, darkColor: v } }))} />
            <ColorField label="Fondo claro" value={content.style.lightColor} fallback={DEFAULT_LIGHT} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, lightColor: v } }))} />
            <ColorField label="Fondo de la cinta" value={content.style.ribbonColor} fallback={content.style.darkColor || DEFAULT_DARK} onChange={(v) => patch((c) => ({ ...c, style: { ...c.style, ribbonColor: v } }))} />
          </div>
          <div>
            <label className={labelCls}>Fondo del color de la marca</label>
            <select value={content.style.pattern} onChange={(e) => patch((c) => ({ ...c, style: { ...c.style, pattern: e.target.value === "grid" || e.target.value === "diamonds" ? e.target.value : "" } }))} className={inputCls}>
              <option value="">Liso</option>
              <option value="grid">Grilla de cuaderno</option>
              <option value="diamonds">Enrejado en diagonal</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Estilo general</label>
            <select value={content.style.look} onChange={(e) => patch((c) => ({ ...c, style: { ...c.style, look: e.target.value === "retro" ? "retro" : "" } }))} className={inputCls}>
              <option value="">Clásico</option>
              <option value="retro">Retro americano: bordes gruesos, sombras duras y cinta con damero</option>
            </select>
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
                  De casa a nuestro propio local. <span style={{ color: brand }}>Y esto recién empieza.</span>
                </p>
              </>
            )}
          </div>
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={saving || !dirty} className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50">
            {saving ? "Guardando..." : "Guardar y publicar"}
          </button>
          <button type="button" onClick={() => setPreviewOpen(true)} className="rounded-lg border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-50">
            Vista previa
          </button>
          {dirty && !saving && <span className="text-sm text-amber-700">Tenés cambios sin guardar.</span>}
          {savedAt && !dirty && <span className="text-sm text-emerald-700">Guardado.</span>}
        </div>
      </div>

      {previewOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-neutral-900/80 p-3 sm:p-6" role="dialog" aria-label="Vista previa del Club">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex overflow-hidden rounded-lg border border-white/30 text-sm font-semibold text-white">
              <button type="button" onClick={() => setDevice("mobile")} className={"px-4 py-2 " + (device === "mobile" ? "bg-white text-neutral-900" : "hover:bg-white/10")}>
                Celular
              </button>
              <button type="button" onClick={() => setDevice("desktop")} className={"px-4 py-2 " + (device === "desktop" ? "bg-white text-neutral-900" : "hover:bg-white/10")}>
                Computadora
              </button>
            </div>
            <p className="hidden text-xs text-white/70 sm:block">Muestra tus cambios aunque todavía no los hayas guardado.{dirty ? " Para que lo vean los clientes, tocá “Guardar y publicar”." : ""}</p>
            <button type="button" onClick={() => setPreviewOpen(false)} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-100">
              Cerrar
            </button>
          </div>
          <div className="flex min-h-0 flex-1 justify-center">
            <iframe
              ref={frameRef}
              title="Vista previa del Club"
              src="/vista-previa-club"
              style={device === "mobile" ? { width: 390 } : { width: "100%", maxWidth: 1280 }}
              className="h-full max-w-full rounded-2xl border-0 bg-white shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
