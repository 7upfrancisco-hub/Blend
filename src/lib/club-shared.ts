import { isStorefrontFontKey } from "@/lib/storefront-fonts";
import { isValidHex } from "@/lib/theme-color";

// Club (integración "club"): tipos, límites y contenido de la landing, compartidos entre el servidor, el
// panel del local y la página pública. Sin Prisma ni imports de server: se usa desde el cliente.
//
// El Inicio del Club es una estructura que cada local arma desde el panel: bienvenida, accesos a Mis coins /
// Mis premios / Mis compras, un bloque breve de "¿Quiénes somos?" que lleva a una vista de historia con
// capítulos, y un cierre de marca. Todo vive en `ClubSettings.content` (Json, versión 2) y nada está escrito
// en el código de un local en particular.

export const CLUB_KEY = "club" as const;

export const CLUB_TITLE_MAX = 80;
// Lado más largo de las fotos (se achican antes de subir).
export const CLUB_GALLERY_DIM = 1400;
// Los personajes son decorativos y suelen ser PNG con transparencia: se conservan más chicos.
export const CLUB_CHARACTER_DIM = 900;

// Videos de fondo (banner y cierre): cortos y livianos, sin sonido. El tope de peso lo hace cumplir el servidor al
// emitir el permiso de subida; el de duración lo controla el panel al elegir el archivo.
export const CLUB_VIDEO = {
  maxBytes: 15 * 1024 * 1024,
  maxSeconds: 20,
  types: ["video/mp4", "video/webm"] as readonly string[],
} as const;

export const CLUB_LIMITS = {
  tagline: 120,
  eyebrow: 40,
  headline: 90,
  text: 1200,
  // La presentación ("¿Quiénes somos?") son hasta 2 párrafos cortos.
  aboutParagraphs: 2,
  aboutParagraph: 280,
  chapterLabel: 24,
  chapterTitle: 80,
  chapterText: 400,
  caption: 80,
  // Frase de la cinta que corre entre secciones.
  ribbon: 60,
  buttonLabel: 30,
  chapters: 10,
  moments: 8,
  characters: 4,
  alt: 120,
  // Favoritos: productos reales del catálogo.
  favorites: 8,
  // Mundo del local: personajes con ficha, novedades y fotos.
  worldCharacters: 6,
  characterName: 40,
  characterText: 280,
  worldNews: 6,
  newsTitle: 80,
  newsText: 300,
  worldPhotos: 8,
  link: 300,
} as const;

// Fondo de una sección: oscuro, del color de la marca o claro. Los tres colores se pueden cambiar en "style".
export type ClubTone = "dark" | "accent" | "light";
export const CLUB_TONES: ClubTone[] = ["dark", "accent", "light"];
export const CLUB_TONE_LABELS: Record<ClubTone, string> = {
  dark: "Oscuro",
  accent: "Color de la marca",
  light: "Claro",
};

// Secciones del Inicio que el local puede prender, apagar y reordenar. El banner va siempre arriba y la historia
// es una vista aparte, así que no figuran acá.
export const CLUB_SECTION_KEYS = ["welcome", "access", "next", "favorites", "about", "world", "closing"] as const;
export type ClubSectionKey = (typeof CLUB_SECTION_KEYS)[number];
export const CLUB_SECTION_LABELS: Record<ClubSectionKey, string> = {
  welcome: "Bienvenida",
  access: "Accesos",
  next: "Próximo beneficio",
  favorites: "Favoritos",
  about: "Quiénes somos",
  world: "Mundo del local",
  closing: "Cierre",
};

export interface ClubChapter {
  // Etiqueta corta opcional: un año, "Capítulo 1"…
  label: string;
  title: string;
  text: string;
  imageUrl: string;
  // Descripción de la foto para quien no la ve (lectores de pantalla). Vacía = se usa el titular.
  imageAlt: string;
}

// Un personaje (o integrante) de la marca con su ficha breve: se toca y se abre.
export interface ClubCharacterCard {
  name: string;
  text: string;
  imageUrl: string;
}

// Una novedad del local. Se ve en el Club solo si está publicada y su fecha ya llegó (sin fecha = ya).
export type ClubNewsStatus = "published" | "draft";
export interface ClubNews {
  title: string;
  text: string;
  imageUrl: string;
  // AAAA-MM-DD o vacío.
  publishAt: string;
  status: ClubNewsStatus;
  // Botón opcional: un enlace a una página del sitio (empieza con /) o a una dirección https.
  buttonLabel: string;
  linkUrl: string;
}

export interface ClubMoment {
  imageUrl: string;
  caption: string;
}

export interface ClubContent {
  // Bajada que va debajo del título, sobre el banner.
  tagline: string;
  // Video de fondo del banner (opcional). La imagen del banner (Personalización) queda de respaldo y de portada.
  banner: { videoUrl: string };
  // Orden de las secciones del Inicio (siempre trae todas; cada una se apaga con su propio `enabled`).
  order: ClubSectionKey[];
  // Bienvenida al Club: título breve, una frase y un botón que lleva a los accesos.
  // `animated`: los personajes de la marca (los de "Personajes y recursos decorativos") se mueven en la portada.
  // `ribbon`: frase de la cinta animada al pie de la bienvenida (vacío = sin cinta).
  welcome: { enabled: boolean; tone: ClubTone; eyebrow: string; headline: string; text: string; buttonLabel: string; animated: boolean; ribbon: string };
  // Tarjetas tocables: Mis coins, Mis premios y Mis compras.
  access: { enabled: boolean; tone: ClubTone; title: string };
  // Próximo beneficio: barra de avance del cliente con el personaje de la marca. Los números salen de Fidelización;
  // acá solo se elige el título, el fondo y (si se quiere uno distinto a los de la marca) el personaje.
  next: { enabled: boolean; tone: ClubTone; title: string; characterUrl: string };
  // Favoritos: un carrusel de productos reales del catálogo (con su precio y disponibilidad de hoy).
  favorites: { enabled: boolean; tone: ClubTone; title: string; productIds: string[] };
  // Bloque editorial corto, con foto y un botón que abre la vista de historia.
  about: { enabled: boolean; tone: ClubTone; eyebrow: string; title: string; text: string; imageUrl: string; imageAlt: string; buttonLabel: string };
  // Mundo del local: personajes con ficha, novedades administrables y fotos del local.
  world: { enabled: boolean; tone: ClubTone; title: string; text: string; characters: ClubCharacterCard[]; news: ClubNews[]; photosTitle: string; photos: ClubMoment[] };
  // Vista secundaria: capítulos con foto y, si el local quiere, fotos sueltas con epígrafe.
  history: { tone: ClubTone; title: string; text: string; chapters: ClubChapter[]; momentsTitle: string; moments: ClubMoment[] };
  // Cierre de marca: imagen (opcional) y mensaje.
  closing: { enabled: boolean; tone: ClubTone; title: string; text: string; imageUrl: string; videoUrl: string; buttonLabel: string; ribbon: string };
  // Personajes u otros recursos decorativos (PNG con transparencia). Vacío = se usan las imágenes del pie
  // de la carta (Personalización), si el local las cargó.
  characters: string[];
  style: {
    // Colores de las secciones (vacío = por defecto: negro, color de la marca de Personalización, blanco).
    accentColor: string;
    darkColor: string;
    lightColor: string;
    // Fondo de la cinta animada (vacío = el fondo oscuro).
    ribbonColor: string;
    // Trama de fondo sobre el color de la marca (vacío = lisa, "grid" = grilla de cuaderno, "diamonds" = enrejado en diagonal).
    pattern: ClubPattern;
    // Estilo general (vacío = clásico, "retro" = bordes gruesos, sombras duras, títulos de cartel y cinta con damero).
    look: ClubLook;
    // Tipografía de los títulos (vacío = la de la carta).
    headingFont: string;
  };
}

export const DEFAULT_DARK = "#0c0c0d";
export const DEFAULT_LIGHT = "#ffffff";

export function defaultClubContent(): ClubContent {
  return {
    tagline: "",
    banner: { videoUrl: "" },
    order: [...CLUB_SECTION_KEYS],
    // Inicio luminoso: fondos claros, el color de la marca como acento y el oscuro solo si el local lo elige.
    welcome: { enabled: true, tone: "light", eyebrow: "", headline: "Bienvenido al Club", text: "Pedí, sumá coins y canjeá tus premios.", buttonLabel: "Ver mis beneficios", animated: true, ribbon: "" },
    access: { enabled: true, tone: "light", title: "Tu Club" },
    next: { enabled: true, tone: "accent", title: "Tu próximo beneficio", characterUrl: "" },
    favorites: { enabled: true, tone: "light", title: "Nuestros favoritos", productIds: [] },
    about: { enabled: true, tone: "light", eyebrow: "", title: "¿Quiénes somos?", text: "", imageUrl: "", imageAlt: "", buttonLabel: "Conocé nuestra historia" },
    world: { enabled: true, tone: "accent", title: "Nuestro mundo", text: "", characters: [], news: [], photosTitle: "", photos: [] },
    history: { tone: "light", title: "Nuestra historia", text: "", chapters: [], momentsTitle: "", moments: [] },
    closing: { enabled: true, tone: "accent", title: "¿Te preparamos algo rico?", text: "", imageUrl: "", videoUrl: "", buttonLabel: "Volver a pedir", ribbon: "" },
    characters: [],
    style: { accentColor: "", darkColor: "", lightColor: "", ribbonColor: "", pattern: "", look: "", headingFont: "" },
  };
}

// --- Texto limpio ---------------------------------------------------------------------------------------------

// Lo que el local pegó a veces trae símbolos de edición (## títulos, **negritas**, listas con guiones…): en la
// página pública nunca se tienen que ver. Se limpian al mostrar; lo guardado no se toca.
export function plainClubText(input: string): string {
  return (input ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s*/, "")
        .replace(/^\s*>\s?/, "")
        .replace(/^\s*[-*+]\s+/, "• ")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__)(.+?)\1/g, "$2")
        .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=$|[\s).,;:!?])/g, "$1$2")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/, "")
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Párrafos de un texto, separados por una línea en blanco, ya sin símbolos de edición.
export function clubParagraphs(text: string): string[] {
  return plainClubText(text)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

// --- Lectura tolerante (lo guardado puede venir incompleto o de una versión anterior) ----------------------

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const tone = (v: unknown, fallback: ClubTone): ClubTone => (CLUB_TONES.includes(v as ClubTone) ? (v as ClubTone) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const has = (o: Record<string, unknown>, k: string): boolean => k in o;

// Id de un producto (cuid): letras y números, sin símbolos.
const PRODUCT_ID_RE = /^[A-Za-z0-9_-]{8,60}$/;

// Fecha AAAA-MM-DD válida.
export function isClubDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// Un enlace es una página del sitio (/algo) o una dirección https: nunca javascript:, data: ni "//otro-sitio".
export function isClubLinkUrl(u: unknown): u is string {
  return typeof u === "string" && u.length <= 300 && (/^\/(?!\/)\S*$/.test(u.trim()) || /^https:\/\/\S+$/i.test(u.trim()));
}

// Hoy en Argentina (AAAA-MM-DD): las novedades se publican por día, no por hora.
export function clubToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// ¿Esta novedad se ve hoy en el Club?
export function isClubNewsLive(n: Pick<ClubNews, "status" | "publishAt">, today = clubToday()): boolean {
  return n.status === "published" && (n.publishAt === "" || n.publishAt <= today);
}

// El orden guardado, completo y sin repetidos. Una sección que no figura (porque se agregó después de guardar) se
// ubica detrás de la que la precede por defecto, así un Club ya guardado no se desordena al sumar secciones nuevas.
function normalizeClubOrder(v: unknown): ClubSectionKey[] {
  const out: ClubSectionKey[] = [];
  for (const k of arr(v)) {
    if (CLUB_SECTION_KEYS.includes(k as ClubSectionKey) && !out.includes(k as ClubSectionKey)) out.push(k as ClubSectionKey);
  }
  CLUB_SECTION_KEYS.forEach((key, i) => {
    if (out.includes(key)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = out.indexOf(CLUB_SECTION_KEYS[j]);
      if (p >= 0) {
        at = p + 1;
        break;
      }
    }
    out.splice(at, 0, key);
  });
  return out;
}

// Un video es una dirección http(s) o una ruta del sitio que termina en .mp4 o .webm.
export function isClubVideoUrl(u: unknown): u is string {
  return typeof u === "string" && u.length <= 600 && /^(https?:\/\/|\/)\S+\.(mp4|webm)(\?\S*)?$/i.test(u.trim());
}

// Una foto es una dirección http(s) o una ruta del sitio: nunca javascript:, data: ni texto cualquiera.
export function isClubImageUrl(u: unknown): u is string {
  return typeof u === "string" && u.length <= 600 && /^(https?:\/\/|\/)/i.test(u.trim());
}
const img = (v: unknown): string => (isClubImageUrl(v) ? v.trim() : "");
const vid = (v: unknown): string => (isClubVideoUrl(v) ? v.trim() : "");
const hex = (v: unknown): string => (typeof v === "string" && isValidHex(v.trim()) ? v.trim().toLowerCase() : "");

// Completa lo que falte con los valores por defecto y descarta lo inválido. Nunca falla.
export function normalizeClubContent(raw: unknown): ClubContent {
  const d = defaultClubContent();
  const r = rec(raw);
  const welcome = rec(r.welcome);
  const access = rec(r.access);
  const next = rec(r.next);
  const favorites = rec(r.favorites);
  const world = rec(r.world);
  const about = rec(r.about);
  const history = rec(r.history);
  const closing = rec(r.closing);
  const style = rec(r.style);
  const L = CLUB_LIMITS;
  return {
    tagline: str(r.tagline, L.tagline),
    banner: { videoUrl: vid(rec(r.banner).videoUrl) },
    order: normalizeClubOrder(r.order),
    welcome: {
      enabled: bool(welcome.enabled, d.welcome.enabled),
      tone: tone(welcome.tone, d.welcome.tone),
      eyebrow: str(welcome.eyebrow, L.eyebrow),
      headline: has(welcome, "headline") ? str(welcome.headline, L.headline) : d.welcome.headline,
      text: has(welcome, "text") ? str(welcome.text, L.text) : d.welcome.text,
      buttonLabel: has(welcome, "buttonLabel") ? str(welcome.buttonLabel, L.buttonLabel) : d.welcome.buttonLabel,
      animated: bool(welcome.animated, d.welcome.animated),
      ribbon: str(welcome.ribbon, L.ribbon),
    },
    access: {
      enabled: bool(access.enabled, d.access.enabled),
      tone: tone(access.tone, d.access.tone),
      title: has(access, "title") ? str(access.title, L.headline) : d.access.title,
    },
    next: {
      enabled: bool(next.enabled, d.next.enabled),
      tone: tone(next.tone, d.next.tone),
      title: has(next, "title") ? str(next.title, L.headline) : d.next.title,
      characterUrl: img(next.characterUrl),
    },
    favorites: {
      enabled: bool(favorites.enabled, d.favorites.enabled),
      tone: tone(favorites.tone, d.favorites.tone),
      title: has(favorites, "title") ? str(favorites.title, L.headline) : d.favorites.title,
      productIds: [...new Set(arr(favorites.productIds).map((v) => str(v, 60)).filter((v) => PRODUCT_ID_RE.test(v)))].slice(0, L.favorites),
    },
    world: {
      enabled: bool(world.enabled, d.world.enabled),
      tone: tone(world.tone, d.world.tone),
      title: has(world, "title") ? str(world.title, L.headline) : d.world.title,
      text: str(world.text, L.chapterText),
      characters: arr(world.characters)
        .slice(0, L.worldCharacters)
        .map((it) => {
          const o = rec(it);
          return { name: str(o.name, L.characterName), text: str(o.text, L.characterText), imageUrl: img(o.imageUrl) };
        })
        .filter((it) => it.name || it.imageUrl),
      news: arr(world.news)
        .slice(0, L.worldNews)
        .map((it) => {
          const o = rec(it);
          const linkUrl = isClubLinkUrl(o.linkUrl) ? o.linkUrl.trim() : "";
          return {
            title: str(o.title, L.newsTitle),
            text: str(o.text, L.newsText),
            imageUrl: img(o.imageUrl),
            publishAt: isClubDate(o.publishAt) ? o.publishAt : "",
            status: o.status === "draft" ? ("draft" as const) : ("published" as const),
            buttonLabel: linkUrl ? str(o.buttonLabel, L.buttonLabel) : "",
            linkUrl,
          };
        })
        .filter((it) => it.title || it.text || it.imageUrl),
      photosTitle: str(world.photosTitle, L.headline),
      photos: arr(world.photos)
        .slice(0, L.worldPhotos)
        .map((it) => {
          const o = rec(it);
          return { imageUrl: img(o.imageUrl), caption: str(o.caption, L.caption) };
        })
        .filter((it) => it.imageUrl),
    },
    about: {
      enabled: bool(about.enabled, d.about.enabled),
      tone: tone(about.tone, d.about.tone),
      eyebrow: str(about.eyebrow, L.eyebrow),
      title: has(about, "title") ? str(about.title, L.headline) : d.about.title,
      // La presentación muestra como mucho 2 párrafos: si venía más texto, el resto no se usa.
      text: clubParagraphs(str(about.text, L.text)).slice(0, L.aboutParagraphs).join("\n\n"),
      imageUrl: img(about.imageUrl),
      imageAlt: str(about.imageAlt, L.alt),
      buttonLabel: has(about, "buttonLabel") ? str(about.buttonLabel, L.buttonLabel) : d.about.buttonLabel,
    },
    history: {
      tone: tone(history.tone, d.history.tone),
      title: has(history, "title") ? str(history.title, L.headline) : d.history.title,
      text: str(history.text, L.chapterText),
      chapters: arr(history.chapters)
        .slice(0, L.chapters)
        .map((it) => {
          const o = rec(it);
          return { label: str(o.label, L.chapterLabel), title: str(o.title, L.chapterTitle), text: str(o.text, L.chapterText), imageUrl: img(o.imageUrl), imageAlt: str(o.imageAlt, L.alt) };
        })
        .filter((it) => it.label || it.title || it.text || it.imageUrl),
      momentsTitle: str(history.momentsTitle, L.headline),
      moments: arr(history.moments)
        .slice(0, L.moments)
        .map((it) => {
          const o = rec(it);
          return { imageUrl: img(o.imageUrl), caption: str(o.caption, L.caption) };
        })
        .filter((it) => it.imageUrl),
    },
    closing: {
      enabled: bool(closing.enabled, d.closing.enabled),
      tone: tone(closing.tone, d.closing.tone),
      title: has(closing, "title") ? str(closing.title, L.headline) : d.closing.title,
      text: str(closing.text, L.chapterText),
      imageUrl: img(closing.imageUrl),
      videoUrl: vid(closing.videoUrl),
      ribbon: str(closing.ribbon, L.ribbon),
      buttonLabel: has(closing, "buttonLabel") ? str(closing.buttonLabel, L.buttonLabel) : d.closing.buttonLabel,
    },
    characters: arr(r.characters).map(img).filter(Boolean).slice(0, L.characters),
    style: {
      accentColor: hex(style.accentColor),
      darkColor: hex(style.darkColor),
      lightColor: hex(style.lightColor),
      ribbonColor: hex(style.ribbonColor),
      pattern: CLUB_PATTERNS.includes(style.pattern as ClubPattern) ? (style.pattern as ClubPattern) : "",
      look: CLUB_LOOKS.includes(style.look as ClubLook) ? (style.look as ClubLook) : "",
      headingFont: typeof style.headingFont === "string" && isStorefrontFontKey(style.headingFont) ? style.headingFont : "",
    },
  };
}

// La primera versión de la landing (introducción, línea de tiempo, fotos, beneficios): se acomoda en la
// estructura nueva para que lo que un local ya guardó no se pierda.
function fromV1(raw: Record<string, unknown>): unknown {
  const intro = rec(raw.intro);
  const timeline = rec(raw.timeline);
  const moments = rec(raw.moments);
  const closing = rec(raw.closing);
  return {
    tagline: raw.tagline,
    welcome: { tone: intro.tone, eyebrow: intro.eyebrow, ...(intro.headline ? { headline: intro.headline } : {}) },
    about: { text: intro.text, imageUrl: intro.imageUrl },
    history: {
      tone: timeline.tone,
      ...(has(timeline, "title") ? { title: timeline.title } : {}),
      chapters: arr(timeline.items).map((it) => {
        const o = rec(it);
        return { label: o.year, title: o.title, text: o.text, imageUrl: o.imageUrl };
      }),
      momentsTitle: moments.title,
      moments: moments.items,
    },
    closing: { enabled: closing.enabled, tone: closing.tone, title: closing.title, text: closing.text, buttonLabel: closing.buttonLabel },
    characters: raw.characters,
    style: raw.style,
  };
}

// Lo que se guardó antes de que existiera la landing: un texto y una galería. Se muestran como el bloque
// "¿Quiénes somos?" y las fotos de la historia, para que un Club ya publicado no quede vacío ni cambie sin que
// el local lo pida.
export function clubContentFromLegacy(story: string, gallery: string[]): ClubContent {
  const c = defaultClubContent();
  // El título de un texto viejo ("## NUESTRA HISTORIA…") ya lo pone la sección: se descarta, y de lo que sigue
  // se usan los 2 primeros párrafos.
  const body = story.replace(/^\s*#{1,6}[^\n]*\n+/, "");
  c.about.text = clubParagraphs(body).slice(0, CLUB_LIMITS.aboutParagraphs).join("\n\n");
  c.history.moments = gallery.filter(isClubImageUrl).slice(0, CLUB_LIMITS.moments).map((imageUrl) => ({ imageUrl, caption: "" }));
  return c;
}

export type ClubPattern = "" | "grid" | "diamonds";
export type ClubLook = "" | "retro";
export const CLUB_PATTERNS: ClubPattern[] = ["", "grid", "diamonds"];
export const CLUB_LOOKS: ClubLook[] = ["", "retro"];
export const CLUB_CONTENT_VERSION = 2;

// El contenido que vale: el de la versión actual si el local ya la guardó; la primera versión, acomodada; o,
// si nunca se guardó una landing, lo que venía de antes.
export function resolveClubContent(raw: unknown, story: string, gallery: string[]): ClubContent {
  const r = rec(raw);
  if (r.version === CLUB_CONTENT_VERSION) return normalizeClubContent(raw);
  if (r.version === 1) return normalizeClubContent(fromV1(r));
  return clubContentFromLegacy(story, gallery);
}

// Para guardar: valida estrictamente (a diferencia de `normalize`, que descarta en silencio).
export function parseClubContent(raw: unknown): { ok: true; content: ClubContent } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "El contenido del Club no es válido." };
  const r = rec(raw);
  const L = CLUB_LIMITS;
  const tooLong = (name: string, v: unknown, max: number) =>
    typeof v === "string" && v.trim().length > max ? `${name}: máximo ${max} caracteres.` : null;
  const checks: (string | null)[] = [
    tooLong("La bajada", r.tagline, L.tagline),
    tooLong("El pretítulo de la bienvenida", rec(r.welcome).eyebrow, L.eyebrow),
    tooLong("El título de la bienvenida", rec(r.welcome).headline, L.headline),
    tooLong("El texto de la bienvenida", rec(r.welcome).text, L.text),
    tooLong("El botón de la bienvenida", rec(r.welcome).buttonLabel, L.buttonLabel),
    tooLong("La cinta de la bienvenida", rec(r.welcome).ribbon, L.ribbon),
    tooLong("La cinta del cierre", rec(r.closing).ribbon, L.ribbon),
    tooLong("El título de los accesos", rec(r.access).title, L.headline),
    tooLong("El título del próximo beneficio", rec(r.next).title, L.headline),
    tooLong("El título de Favoritos", rec(r.favorites).title, L.headline),
    tooLong("El título del Mundo del local", rec(r.world).title, L.headline),
    tooLong("El texto del Mundo del local", rec(r.world).text, L.chapterText),
    tooLong("El título de las fotos del Mundo del local", rec(r.world).photosTitle, L.headline),
    tooLong("La descripción de la foto de Quiénes somos", rec(r.about).imageAlt, L.alt),
    tooLong("El pretítulo de Quiénes somos", rec(r.about).eyebrow, L.eyebrow),
    tooLong("El título de Quiénes somos", rec(r.about).title, L.headline),
    tooLong("El botón de Quiénes somos", rec(r.about).buttonLabel, L.buttonLabel),
    tooLong("El título de la historia", rec(r.history).title, L.headline),
    tooLong("El texto de la historia", rec(r.history).text, L.chapterText),
    tooLong("El título de las fotos", rec(r.history).momentsTitle, L.headline),
    tooLong("El título del cierre", rec(r.closing).title, L.headline),
    tooLong("El texto del cierre", rec(r.closing).text, L.chapterText),
    tooLong("El botón del cierre", rec(r.closing).buttonLabel, L.buttonLabel),
  ];
  const aboutText = rec(r.about).text;
  if (typeof aboutText === "string") {
    const paragraphs = aboutText.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length > L.aboutParagraphs) return { ok: false, error: `La presentación admite hasta ${L.aboutParagraphs} párrafos.` };
    if (paragraphs.some((p) => p.length > L.aboutParagraph)) {
      return { ok: false, error: `Cada párrafo de la presentación puede tener hasta ${L.aboutParagraph} caracteres.` };
    }
  }
  if (r.order !== undefined) {
    const order = r.order;
    if (!Array.isArray(order) || order.some((k, i) => !CLUB_SECTION_KEYS.includes(k as ClubSectionKey) || order.indexOf(k) !== i)) {
      return { ok: false, error: "El orden de las secciones no es válido." };
    }
  }
  const lists: [string, unknown, number][] = [
    ["Los capítulos", rec(r.history).chapters, L.chapters],
    ["Las fotos", rec(r.history).moments, L.moments],
    ["Los personajes", r.characters, L.characters],
    ["Los favoritos", rec(r.favorites).productIds, L.favorites],
    ["Los personajes del Mundo del local", rec(r.world).characters, L.worldCharacters],
    ["Las novedades", rec(r.world).news, L.worldNews],
    ["Las fotos del Mundo del local", rec(r.world).photos, L.worldPhotos],
  ];
  for (const [name, list, max] of lists) {
    if (list !== undefined && !Array.isArray(list)) return { ok: false, error: `${name} no es válido.` };
    if (Array.isArray(list) && list.length > max) return { ok: false, error: `${name}: máximo ${max}.` };
  }
  for (const it of arr(rec(r.history).chapters)) {
    const o = rec(it);
    checks.push(tooLong("La descripción de la foto de un capítulo", o.imageAlt, L.alt), tooLong("La etiqueta de un capítulo", o.label, L.chapterLabel), tooLong("El título de un capítulo", o.title, L.chapterTitle), tooLong("El texto de un capítulo", o.text, L.chapterText));
    if (o.imageUrl && !isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna foto de los capítulos no es válida." };
  }
  for (const id of arr(rec(r.favorites).productIds)) {
    if (typeof id !== "string" || !PRODUCT_ID_RE.test(id)) return { ok: false, error: "Algún favorito no es un producto válido." };
  }
  if (new Set(arr(rec(r.favorites).productIds)).size !== arr(rec(r.favorites).productIds).length) return { ok: false, error: "Un producto no puede estar dos veces en Favoritos." };
  for (const it of arr(rec(r.world).characters)) {
    const o = rec(it);
    checks.push(tooLong("El nombre de un personaje", o.name, L.characterName), tooLong("La ficha de un personaje", o.text, L.characterText));
    if (o.imageUrl && !isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna imagen de los personajes del Mundo del local no es válida." };
  }
  for (const it of arr(rec(r.world).news)) {
    const o = rec(it);
    checks.push(tooLong("El título de una novedad", o.title, L.newsTitle), tooLong("El texto de una novedad", o.text, L.newsText), tooLong("El botón de una novedad", o.buttonLabel, L.buttonLabel));
    if (o.imageUrl && !isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna imagen de las novedades no es válida." };
    if (o.publishAt !== undefined && o.publishAt !== "" && !isClubDate(o.publishAt)) return { ok: false, error: "La fecha de publicación de una novedad no es válida." };
    if (o.status !== undefined && o.status !== "published" && o.status !== "draft") return { ok: false, error: "El estado de una novedad no es válido." };
    if (o.linkUrl && !isClubLinkUrl(o.linkUrl)) return { ok: false, error: "El enlace de una novedad tiene que empezar con / o con https://." };
  }
  for (const it of arr(rec(r.world).photos)) {
    const o = rec(it);
    checks.push(tooLong("Un epígrafe del Mundo del local", o.caption, L.caption));
    if (!isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna foto del Mundo del local no es válida." };
  }
  for (const it of arr(rec(r.history).moments)) {
    const o = rec(it);
    checks.push(tooLong("Un epígrafe", o.caption, L.caption));
    if (!isClubImageUrl(o.imageUrl)) return { ok: false, error: "Alguna foto no es válida." };
  }
  if (rec(r.next).characterUrl && !isClubImageUrl(rec(r.next).characterUrl)) return { ok: false, error: "El personaje del próximo beneficio no es válido." };
  if (rec(r.about).imageUrl && !isClubImageUrl(rec(r.about).imageUrl)) return { ok: false, error: "La foto de Quiénes somos no es válida." };
  if (rec(r.closing).imageUrl && !isClubImageUrl(rec(r.closing).imageUrl)) return { ok: false, error: "La imagen del cierre no es válida." };
  if (rec(r.banner).videoUrl && !isClubVideoUrl(rec(r.banner).videoUrl)) return { ok: false, error: "El video del banner no es válido (tiene que ser .mp4 o .webm)." };
  if (rec(r.closing).videoUrl && !isClubVideoUrl(rec(r.closing).videoUrl)) return { ok: false, error: "El video del cierre no es válido (tiene que ser .mp4 o .webm)." };
  for (const u of arr(r.characters)) {
    if (!isClubImageUrl(u)) return { ok: false, error: "Algún personaje no es válido." };
  }
  const style = rec(r.style);
  for (const k of ["accentColor", "darkColor", "lightColor", "ribbonColor"] as const) {
    const v = style[k];
    if (v !== undefined && v !== "" && !(typeof v === "string" && isValidHex(v.trim()))) {
      return { ok: false, error: "Los colores tienen que ser del tipo #RRGGBB." };
    }
  }
  if (style.pattern !== undefined && !CLUB_PATTERNS.includes(style.pattern as ClubPattern)) return { ok: false, error: "La trama elegida no existe." };
  if (style.look !== undefined && !CLUB_LOOKS.includes(style.look as ClubLook)) return { ok: false, error: "El estilo elegido no existe." };
  if (style.headingFont && !(typeof style.headingFont === "string" && isStorefrontFontKey(style.headingFont))) {
    return { ok: false, error: "La tipografía elegida no existe." };
  }
  for (const section of ["welcome", "access", "next", "favorites", "about", "world", "history", "closing"] as const) {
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

// Un favorito ya resuelto con el catálogo de hoy: nombre, foto y precio vigentes. Si el producto ya no está a la
// venta (desactivado, sin stock), no figura.
export interface ClubFavoriteDTO {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  price: number;
  // El precio es "desde": el producto tiene variantes con precios distintos.
  fromPrice: boolean;
  discountPrice: number | null;
}

// Los favoritos elegidos, en el orden elegido, tomando lo que hoy se ve en la carta.
export function resolveClubFavorites(menu: import("@/types").CategoryDTO[], ids: string[]): ClubFavoriteDTO[] {
  const byId = new Map(menu.flatMap((c) => c.products).map((p) => [p.id, p]));
  const out: ClubFavoriteDTO[] = [];
  for (const id of ids) {
    const p = byId.get(id);
    if (!p || !p.available) continue;
    const prices = (p.variants ?? []).filter((v) => v.active).map((v) => v.price);
    out.push({
      id: p.id,
      name: p.name,
      description: p.description ?? "",
      imageUrl: p.imageUrl,
      price: prices.length > 0 ? Math.min(...prices) : p.price,
      fromPrice: prices.length > 1 && Math.min(...prices) !== Math.max(...prices),
      discountPrice: prices.length > 0 ? null : p.discountPrice,
    });
  }
  return out;
}

// Eventos de uso que registra el Club (sin datos personales). Ver src/lib/club-events.ts.
export const CLUB_EVENT_TYPES = ["section_open", "product_click", "rewards_visit", "order_start", "reward_use"] as const;
export type ClubEventType = (typeof CLUB_EVENT_TYPES)[number];
// Dónde se puede "abrir una sección": las del Inicio, la historia y las tres vistas privadas.
export const CLUB_EVENT_SECTIONS: string[] = [...CLUB_SECTION_KEYS, "historia", "coins", "premios", "compras"];

// Un movimiento reciente de Fidelización del cliente (lo que suma, se anula, se desbloquea o se usa). Sin notas
// internas ni nombres de quien los hizo: solo lo que el cliente ya conoce de sus pedidos.
export interface ClubMovementDTO {
  id: string;
  kind: "EARN" | "REVERSAL" | "ISSUE" | "REDEEM";
  // Compras (1) o $ de progreso (EARN/REVERSAL), valor del beneficio (ISSUE) o $ descontados (REDEEM).
  amount: number;
  programId: string | null;
  orderNumber: number | null;
  createdAt: string;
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
  // El texto secundario conserva buen contraste también sobre el color de la marca (que suele ser saturado).
  const mix = (fg: string, strong = false) => (fg === "#ffffff" ? `rgba(255,255,255,${strong ? 0.9 : 0.74})` : `rgba(17,17,17,${strong ? 0.88 : 0.72})`);
  const fgDark = readableOn(dark);
  const fgLight = readableOn(light);
  const fgAccent = readableOn(brand);
  return {
    dark: { bg: dark, fg: fgDark, muted: mix(fgDark), highlight: brand },
    light: { bg: light, fg: fgLight, muted: mix(fgLight), highlight: brand },
    accent: { bg: brand, fg: fgAccent, muted: mix(fgAccent, true), highlight: fgAccent },
  };
}
