import { isStorefrontFontKey } from "@/lib/storefront-fonts";
import { isValidHex } from "@/lib/theme-color";

// Club (integración "club"): tipos, límites y contenido de la landing, compartidos entre el servidor, el
// panel del local y la página pública. Sin Prisma ni imports de server: se usa desde el cliente.
//
// La landing de "Inicio" es una estructura de secciones que cada local arma desde el panel (títulos,
// textos, fotos, línea de tiempo, personajes, colores y tipografía). Todo vive en `ClubSettings.content`
// (Json) y nada está escrito en el código de un local en particular.

export const CLUB_KEY = "club" as const;

export const CLUB_TITLE_MAX = 80;
// Lado más largo de las fotos (se achican antes de subir).
export const CLUB_GALLERY_DIM = 1400;
// Los personajes son decorativos y suelen ser PNG con transparencia: se conservan más chicos.
export const CLUB_CHARACTER_DIM = 900;

export const CLUB_LIMITS = {
  tagline: 120,
  eyebrow: 40,
  headline: 90,
  text: 1200,
  year: 24,
  itemTitle: 80,
  itemText: 400,
  caption: 80,
  buttonLabel: 30,
  timelineItems: 10,
  moments: 8,
  characters: 4,
  benefitItems: 4,
} as const;

// Fondo de una sección: oscuro, del color de la marca o claro. Los tres colores se pueden cambiar en "style".
export type ClubTone = "dark" | "accent" | "light";
export const CLUB_TONES: ClubTone[] = ["dark", "accent", "light"];
export const CLUB_TONE_LABELS: Record<ClubTone, string> = {
  dark: "Oscuro",
  accent: "Color de la marca",
  light: "Claro",
};

export type ClubSectionKey = "intro" | "timeline" | "moments" | "benefits" | "closing";
export const CLUB_SECTION_KEYS: ClubSectionKey[] = ["intro", "timeline", "moments", "benefits", "closing"];

export interface ClubTimelineItem {
  year: string;
  title: string;
  text: string;
  imageUrl: string;
}

export interface ClubMoment {
  imageUrl: string;
  caption: string;
}

export interface ClubBenefitItem {
  title: string;
  text: string;
}

export interface ClubContent {
  // Bajada que va debajo del título, sobre la portada.
  tagline: string;
  intro: { tone: ClubTone; eyebrow: string; headline: string; text: string; imageUrl: string };
  timeline: { tone: ClubTone; title: string; items: ClubTimelineItem[] };
  moments: { tone: ClubTone; title: string; items: ClubMoment[] };
  // Sección que conecta con Mis coins y Mis premios. Con `enabled` en false se oculta.
  benefits: { enabled: boolean; tone: ClubTone; title: string; text: string; items: ClubBenefitItem[] };
  closing: { enabled: boolean; tone: ClubTone; title: string; text: string; buttonLabel: string };
  // Personajes u otros recursos decorativos (PNG con transparencia). Vacío = se usan las imágenes del pie
  // de la carta (Personalización), si el local las cargó.
  characters: string[];
  style: {
    // Colores de las secciones (vacío = por defecto: negro, color de la marca de Personalización, blanco).
    accentColor: string;
    darkColor: string;
    lightColor: string;
    // Tipografía de los títulos (vacío = la de la carta).
    headingFont: string;
  };
}

export const DEFAULT_DARK = "#0c0c0d";
export const DEFAULT_LIGHT = "#ffffff";

export const DEFAULT_BENEFIT_ITEMS: ClubBenefitItem[] = [
  { title: "Sumá coins", text: "Cada pedido entregado te acerca a tu próximo premio." },
  { title: "Ganá premios", text: "Al llegar a la meta, el beneficio se desbloquea solo." },
  { title: "Usalo cuando quieras", text: "Un toque y se aplica al finalizar tu próximo pedido." },
];

export function defaultClubContent(): ClubContent {
  return {
    tagline: "",
    intro: { tone: "dark", eyebrow: "", headline: "", text: "", imageUrl: "" },
    timeline: { tone: "light", title: "Nuestra historia", items: [] },
    moments: { tone: "accent", title: "", items: [] },
    benefits: {
      enabled: true,
      tone: "dark",
      title: "Pedí, sumá y ganá",
      text: "Con cada pedido avanzás en el Club. Mirá tus coins y tus premios cuando quieras.",
      items: DEFAULT_BENEFIT_ITEMS.map((i) => ({ ...i })),
    },
    closing: { enabled: true, tone: "accent", title: "¿Te preparamos algo rico?", text: "", buttonLabel: "Volver a pedir" },
    characters: [],
    style: { accentColor: "", darkColor: "", lightColor: "", headingFont: "" },
  };
}

// --- Lectura tolerante (lo guardado puede venir incompleto o de una versión anterior) ----------------------

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const tone = (v: unknown, fallback: ClubTone): ClubTone => (CLUB_TONES.includes(v as ClubTone) ? (v as ClubTone) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// Una foto es una dirección http(s) o una ruta del sitio: nunca javascript:, data: ni texto cualquiera.
export function isClubImageUrl(u: unknown): u is string {
  return typeof u === "string" && u.length <= 600 && /^(https?:\/\/|\/)/i.test(u.trim());
}
const img = (v: unknown): string => (isClubImageUrl(v) ? v.trim() : "");
const hex = (v: unknown): string => (typeof v === "string" && isValidHex(v.trim()) ? v.trim().toLowerCase() : "");

// Completa lo que falte con los valores por defecto y descarta lo inválido. Nunca falla.
export function normalizeClubContent(raw: unknown): ClubContent {
  const d = defaultClubContent();
  const r = rec(raw);
  const intro = rec(r.intro);
  const timeline = rec(r.timeline);
  const moments = rec(r.moments);
  const benefits = rec(r.benefits);
  const closing = rec(r.closing);
  const style = rec(r.style);
  const L = CLUB_LIMITS;
  return {
    tagline: str(r.tagline, L.tagline),
    intro: {
      tone: tone(intro.tone, d.intro.tone),
      eyebrow: str(intro.eyebrow, L.eyebrow),
      headline: str(intro.headline, L.headline),
      text: str(intro.text, L.text),
      imageUrl: img(intro.imageUrl),
    },
    timeline: {
      tone: tone(timeline.tone, d.timeline.tone),
      title: "title" in timeline ? str(timeline.title, L.headline) : d.timeline.title,
      items: arr(timeline.items)
        .slice(0, L.timelineItems)
        .map((it) => {
          const o = rec(it);
          return { year: str(o.year, L.year), title: str(o.title, L.itemTitle), text: str(o.text, L.itemText), imageUrl: img(o.imageUrl) };
        })
        .filter((it) => it.title || it.text || it.year || it.imageUrl),
    },
    moments: {
      tone: tone(moments.tone, d.moments.tone),
      title: str(moments.title, L.headline),
      items: arr(moments.items)
        .slice(0, L.moments)
        .map((it) => {
          const o = rec(it);
          return { imageUrl: img(o.imageUrl), caption: str(o.caption, L.caption) };
        })
        .filter((it) => it.imageUrl),
    },
    benefits: {
      enabled: bool(benefits.enabled, d.benefits.enabled),
      tone: tone(benefits.tone, d.benefits.tone),
      title: "title" in benefits ? str(benefits.title, L.headline) : d.benefits.title,
      text: "text" in benefits ? str(benefits.text, L.text) : d.benefits.text,
      items:
        "items" in benefits
          ? arr(benefits.items)
              .slice(0, L.benefitItems)
              .map((it) => {
                const o = rec(it);
                return { title: str(o.title, L.itemTitle), text: str(o.text, L.itemText) };
              })
              .filter((it) => it.title || it.text)
          : d.benefits.items,
    },
    closing: {
      enabled: bool(closing.enabled, d.closing.enabled),
      tone: tone(closing.tone, d.closing.tone),
      title: "title" in closing ? str(closing.title, L.headline) : d.closing.title,
      text: str(closing.text, L.itemText),
      buttonLabel: "buttonLabel" in closing ? str(closing.buttonLabel, L.buttonLabel) : d.closing.buttonLabel,
    },
    characters: arr(r.characters).map(img).filter(Boolean).slice(0, L.characters),
    style: {
      accentColor: hex(style.accentColor),
      darkColor: hex(style.darkColor),
      lightColor: hex(style.lightColor),
      headingFont: typeof style.headingFont === "string" && isStorefrontFontKey(style.headingFont) ? style.headingFont : "",
    },
  };
}

// Lo que se guardó antes de que existiera la landing: un texto y una galería. Se muestran como la
// introducción y las fotos, para que un Club ya publicado no quede vacío ni cambie sin que el local lo pida.
export function clubContentFromLegacy(story: string, gallery: string[]): ClubContent {
  const c = defaultClubContent();
  c.intro.text = story.trim().slice(0, CLUB_LIMITS.text);
  c.timeline.items = [];
  c.moments.items = gallery.filter(isClubImageUrl).slice(0, CLUB_LIMITS.moments).map((imageUrl) => ({ imageUrl, caption: "" }));
  return c;
}

// El contenido que vale: el de la landing si el local ya la guardó; si no, el que venía de antes.
export function resolveClubContent(raw: unknown, story: string, gallery: string[]): ClubContent {
  const r = rec(raw);
  return r.version === 1 ? normalizeClubContent(raw) : clubContentFromLegacy(story, gallery);
}

// Para guardar: valida estrictamente (a diferencia de `normalize`, que descarta en silencio).
export function parseClubContent(raw: unknown): { ok: true; content: ClubContent } | { ok: false; error: string } {
  const r = rec(raw);
  if (!raw || typeof raw !== "object") return { ok: false, error: "El contenido del Club no es válido." };
  const L = CLUB_LIMITS;
  const tooLong = (name: string, v: unknown, max: number) =>
    typeof v === "string" && v.trim().length > max ? `${name}: máximo ${max} caracteres.` : null;
  const checks: (string | null)[] = [
    tooLong("La bajada", r.tagline, L.tagline),
    tooLong("El texto de introducción", rec(r.intro).text, L.text),
    tooLong("El título de introducción", rec(r.intro).headline, L.headline),
    tooLong("El pretítulo", rec(r.intro).eyebrow, L.eyebrow),
    tooLong("El texto de beneficios", rec(r.benefits).text, L.text),
    tooLong("El texto del cierre", rec(r.closing).text, L.itemText),
    tooLong("El botón del cierre", rec(r.closing).buttonLabel, L.buttonLabel),
  ];
  const lists: [string, unknown, number][] = [
    ["La línea de tiempo", rec(r.timeline).items, L.timelineItems],
    ["Las fotos", rec(r.moments).items, L.moments],
    ["Los personajes", r.characters, L.characters],
    ["Los beneficios", rec(r.benefits).items, L.benefitItems],
  ];
  for (const [name, list, max] of lists) {
    if (list !== undefined && !Array.isArray(list)) return { ok: false, error: `${name} no es válido.` };
    if (Array.isArray(list) && list.length > max) return { ok: false, error: `${name}: máximo ${max}.` };
  }
  for (const it of arr(rec(r.timeline).items)) {
    const o = rec(it);
    checks.push(tooLong("El año", o.year, L.year), tooLong("El título de un hito", o.title, L.itemTitle), tooLong("El texto de un hito", o.text, L.itemText));
    if (o.imageUrl && !isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna foto de la línea de tiempo no es válida." };
  }
  for (const it of arr(rec(r.moments).items)) {
    const o = rec(it);
    checks.push(tooLong("Un epígrafe", o.caption, L.caption));
    if (!isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna foto no es válida." };
  }
  for (const it of arr(rec(r.benefits).items)) {
    const o = rec(it);
    checks.push(tooLong("El título de un beneficio", o.title, L.itemTitle), tooLong("El texto de un beneficio", o.text, L.itemText));
  }
  if (rec(r.intro).imageUrl && !isClubImageUrl(rec(r.intro).imageUrl)) return { ok: false, error: "La foto de introducción no es válida." };
  for (const u of arr(r.characters)) {
    if (!isClubImageUrl(u)) return { ok: false, error: "Algún personaje no es válido." };
  }
  const style = rec(r.style);
  for (const k of ["accentColor", "darkColor", "lightColor"] as const) {
    const v = style[k];
    if (v !== undefined && v !== "" && !(typeof v === "string" && isValidHex(v.trim()))) {
      return { ok: false, error: "Los colores tienen que ser del tipo #RRGGBB." };
    }
  }
  if (style.headingFont && !(typeof style.headingFont === "string" && isStorefrontFontKey(style.headingFont))) {
    return { ok: false, error: "La tipografía elegida no existe." };
  }
  for (const section of ["intro", "timeline", "moments", "benefits", "closing"] as const) {
    const t = rec(r[section]).tone;
    if (t !== undefined && !CLUB_TONES.includes(t as ClubTone)) return { ok: false, error: "El fondo de una sección no es válido." };
  }
  const bad = checks.find((c) => c);
  if (bad) return { ok: false, error: bad };
  return { ok: true, content: normalizeClubContent(raw) };
}

// Lo que edita el local en el panel.
export interface ClubSettingsDTO {
  enabled: boolean;
  title: string;
  content: ClubContent;
}

// Un pedido en "Mis compras": solo lo mínimo. Sin dirección, teléfono ni detalle de lo pedido:
// el cliente se identifica con teléfono + email, que no es un secreto, así que no se expone más.
export interface ClubOrderDTO {
  id: string;
  number: number;
  createdAt: string;
  total: number;
  status: "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "READY" | "DELIVERED" | "CANCELLED";
  // Nombre del beneficio usado en ese pedido, si lo hubo.
  rewardName: string | null;
}

export const CLUB_ORDER_STATUS_LABEL: Record<ClubOrderDTO["status"], string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo",
  DELIVERED: "Entregado",
  CANCELLED: "Cancelado",
};

// --- Colores de las secciones -------------------------------------------------------------------------------

function luminance(hexColor: string): number {
  const n = parseInt(hexColor.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

// Blanco o casi negro, el que mejor se lee sobre ese fondo.
export function readableOn(bg: string): string {
  const l = luminance(isValidHex(bg) ? bg : DEFAULT_DARK);
  const contrastWhite = 1.05 / (l + 0.05);
  const contrastBlack = (l + 0.05) / 0.06;
  return contrastWhite >= contrastBlack ? "#ffffff" : "#111111";
}

export interface ClubToneColors {
  bg: string;
  fg: string;
  // Texto secundario (más suave que `fg`).
  muted: string;
  // Color de resalte: sobre fondo oscuro o claro es el de la marca; sobre la marca, el texto.
  highlight: string;
}

// Colores de cada fondo a partir de los del local. `accent` es el de la marca (Personalización) salvo
// que el local haya elegido otro para el Club.
export function clubToneColors(style: ClubContent["style"], accent: string): Record<ClubTone, ClubToneColors> {
  const dark = style.darkColor || DEFAULT_DARK;
  const light = style.lightColor || DEFAULT_LIGHT;
  const brand = style.accentColor || accent;
  const mix = (fg: string) => (fg === "#ffffff" ? "rgba(255,255,255,0.72)" : "rgba(17,17,17,0.68)");
  const fgDark = readableOn(dark);
  const fgLight = readableOn(light);
  const fgAccent = readableOn(brand);
  return {
    dark: { bg: dark, fg: fgDark, muted: mix(fgDark), highlight: brand },
    light: { bg: light, fg: fgLight, muted: mix(fgLight), highlight: brand },
    accent: { bg: brand, fg: fgAccent, muted: mix(fgAccent), highlight: fgAccent },
  };
}
