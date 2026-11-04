import { promises as fs } from "node:fs";
import { getPayloadFromClientToken } from "@vercel/blob/client";
import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { clubGate, getPreviewClub, isClubEnabled } from "../src/lib/club";
import { GET as adminGet, PUT as adminPut } from "../src/app/api/admin/club/route";
import * as videoRoute from "../src/app/api/admin/club/video-upload/route";
import { GET as publicGet } from "../src/app/api/[tenant]/club/route";
import { POST as eventRoute } from "../src/app/api/[tenant]/club/event/route";
import { GET as statsGet } from "../src/app/api/admin/club/stats/route";
import { GET as productsGet } from "../src/app/api/admin/club/products/route";
import { getClubStats, parseClubEvent } from "../src/lib/club-events";
import { POST as meRoute } from "../src/app/api/[tenant]/club/me/route";
import { GET as settingsRoute } from "../src/app/api/[tenant]/settings/route";
import {
  CLUB_CONTENT_VERSION,
  CLUB_LIMITS,
  CLUB_VIDEO,
  CLUB_TITLE_MAX,
  clubToneColors,
  defaultClubContent,
  normalizeClubContent,
  plainClubText,
  readableOn,
  resolveClubContent,
  resolveClubFavorites,
  isClubLinkUrl,
  isClubDate,
  isClubNewsLive,
} from "../src/lib/club-shared";
import { earnedText, gainedText, goalText, missingText, movementText, pickNextBenefit } from "../src/lib/club-next";

// Club (integración "club"): la puerta (necesita Club + Fidelización + interruptor), el contenido
// que edita el local, lo que ve el público, la zona privada (teléfono + email, con freno de
// intentos) y que "Mis compras" no filtre datos. Crea locales temporales (zz-club-), los prueba y
// los borra. Se corre con:
//   npx tsx --env-file=.env scripts/verify-club.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
  console.log(results[results.length - 1]);
}
const stamp = Date.now();

async function admin(handler: any, tenantId: string, opts: { body?: unknown; role?: string } = {}) {
  const res = await handler(
    new Request("http://x/api/admin/club", {
      method: opts.body === undefined ? "GET" : "PUT",
      headers: {
        "x-tenant-id": tenantId,
        "x-user-name": "zz-tester",
        "x-user-role": opts.role ?? "MANAGER",
        "content-type": "application/json",
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    })
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function pub(handler: any, slug: string, body?: unknown, ip = "10.0.0.1") {
  const res = await handler(
    new Request("http://x/api/" + slug, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: { tenant: slug } }
  );
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null };
}

const tenantIds: string[] = [];
let periodNumber = 0;

try {
  // ===== 0. Datos ============================================================================================
  const a = await prisma.tenant.create({
    data: { slug: `zz-club-a-${stamp}`, name: "zz club A", settings: { create: { storeName: "Local A", instagramHandle: "@zzlocal", themeColor: "#de4a44", footerImageLeftUrl: "/uploads/pie-izq.webp", footerImageRightUrl: "/uploads/pie-der.webp" } } },
  });
  const b = await prisma.tenant.create({
    data: { slug: `zz-club-b-${stamp}`, name: "zz club B", settings: { create: { storeName: "Local B" } } },
  });
  tenantIds.push(a.id, b.id);

  // ===== 1. Puerta: hacen falta las dos integraciones y el interruptor ======================================
  check("Sin integraciones: la puerta del panel responde 409", (await clubGate(a.id))?.status === 409);
  check("Sin integraciones: GET del panel 409", (await admin(adminGet, a.id)).status === 409);
  check("Sin integraciones: PUT del panel 409", (await admin(adminPut, a.id, { body: { enabled: true, title: "", content: defaultClubContent() } })).status === 409);
  check("Sin integraciones: el Club público da 404", (await pub(publicGet, a.slug)).status === 404);
  check("Sin integraciones: la zona privada da 404", (await pub(meRoute, a.slug, { phone: "1", email: "a@b.co" })).status === 404);
  let s = await pub(settingsRoute, a.slug);
  check("Sin integraciones: la carta no ofrece el Club", s.body?.clubEnabled === false);

  await activateIntegration(a.id, "club", { billingStartsAt: null });
  check("Con el Club (sin Fidelización): la puerta del panel se abre", (await clubGate(a.id)) === null);
  check("Con el Club y sin Fidelización ni interruptor: no se muestra", !(await isClubEnabled(a.id)));

  // El gerente solo: la cocina recibe 403 aunque llegue hasta la ruta.
  check("Cocina: GET del panel 403", (await admin(adminGet, a.id, { role: "KITCHEN" })).status === 403);
  check("Cocina: PUT del panel 403", (await admin(adminPut, a.id, { role: "KITCHEN", body: { enabled: true, title: "", content: defaultClubContent() } })).status === 403);

  // ===== 2. Validaciones del contenido =======================================================================
  const L = CLUB_LIMITS;
  const full = (over: Record<string, unknown> = {}) => ({
    tagline: "Bajada zz",
    welcome: { tone: "dark", eyebrow: "Club", headline: "Bienvenido", text: "Una frase", buttonLabel: "Ver mis beneficios" },
    access: { enabled: true, tone: "light", title: "Tu Club" },
    about: { enabled: true, tone: "dark", eyebrow: "", title: "¿Quiénes somos?", text: "Somos zz.", imageUrl: "/uploads/a.webp", buttonLabel: "Conocé nuestra historia" },
    history: {
      tone: "light",
      title: "Historia",
      text: "",
      chapters: [
        { label: "2019", title: "Empezamos en casa", text: "Primera cocina", imageUrl: "" },
        { label: "", title: "Abrimos nuestro local", text: "Un paso importante", imageUrl: "https://example.com/t.webp" },
      ],
      momentsTitle: "Fotos",
      moments: [{ imageUrl: "https://example.com/a.webp", caption: "Uno" }, { imageUrl: "/uploads/b.webp", caption: "" }],
    },
    closing: { enabled: true, tone: "accent", title: "De casa a nuestro propio local.", text: "Y esto recién empieza.", imageUrl: "https://example.com/cierre.webp", buttonLabel: "Volver a pedir" },
    characters: ["https://example.com/c.webp"],
    style: { accentColor: "#de4a44", darkColor: "", lightColor: "", headingFont: "oswald" },
    ...over,
  });
  const h = (over: Record<string, unknown>) => ({ ...full().history, ...over });
  const put = (content: unknown, over: Record<string, unknown> = {}) => admin(adminPut, a.id, { body: { enabled: true, title: "Club zz", content, ...over } });
  const many = (n: number, mk: (i: number) => unknown) => Array.from({ length: n }, (_, i) => mk(i));

  // Primero un guardado válido, para comprobar después que lo rechazado no lo pisa.
  let r = await put(full());
  check("Guardar un contenido válido: 200", r.status === 200, r.body?.error);
  r = await admin(adminPut, a.id, { body: { title: "x", content: full() } });
  check("Sin el interruptor: 400", r.status === 400, r.body?.error);
  r = await put(full(), { title: "x".repeat(CLUB_TITLE_MAX + 1) });
  check("Título demasiado largo: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { enabled: true, title: "x" } });
  check("Sin contenido: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { enabled: true, title: "x", content: "texto" } });
  check("Contenido que no es un objeto: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { enabled: true, title: "x", content: [1, 2] } });
  check("Contenido que es una lista: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: "no es json" as never });
  check("Cuerpo roto: 400", r.status === 400, r.body?.error);
  r = await put(full({ tagline: "x".repeat(L.tagline + 1) }));
  check("Bajada demasiado larga: 400", r.status === 400, r.body?.error);
  r = await put(full({ welcome: { ...full().welcome, headline: "x".repeat(L.headline + 1) } }));
  check("Título de bienvenida demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ about: { ...full().about, text: "x".repeat(L.aboutParagraph + 1) } }));
  check("Un párrafo de la presentación demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ about: { ...full().about, text: "Uno.\n\nDos.\n\nTres." } }));
  check("Presentación de 3 párrafos: 400", r.status === 400 && /2 párrafos/.test(r.body?.error), r.body?.error);
  r = await put(full({ about: { ...full().about, text: "x".repeat(L.aboutParagraph) + "\n\n" + "y".repeat(L.aboutParagraph) } }));
  check("Presentación de 2 párrafos justo en el tope: 200", r.status === 200 && r.body.content.about.text.split("\n\n").length === 2, r.body?.error);
  r = await put(full({ about: { ...full().about, text: "Una sola línea\ncon salto simple.\n\n\n\nY otro párrafo." } }));
  check("Saltos simples no cuentan como párrafo y las líneas en blanco de más se acomodan", r.status === 200 && r.body.content.about.text === "Una sola línea\ncon salto simple.\n\nY otro párrafo.", JSON.stringify(r.body.content?.about?.text));
  r = await put(full({ about: { ...full().about, text: "**Somos** Rowly’s.\n\n## Nuestra esencia" } }));
  check("Al guardar, la presentación queda sin símbolos de Markdown", r.status === 200 && r.body.content.about.text === "Somos Rowly’s.\n\nNuestra esencia", JSON.stringify(r.body.content?.about?.text));
  r = await put(full());
  r = await put(full({ about: { ...full().about, buttonLabel: "x".repeat(L.buttonLabel + 1) } }));
  check("Botón demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ history: h({ chapters: many(L.chapters + 1, () => ({ label: "", title: "t", text: "", imageUrl: "" })) }) }));
  check("Más capítulos que el tope: 400", r.status === 400, r.body?.error);
  r = await put(full({ history: h({ chapters: [{ label: "", title: "x".repeat(L.chapterTitle + 1), text: "", imageUrl: "" }] }) }));
  check("Titular de capítulo demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ history: h({ chapters: [{ label: "", title: "t", text: "x".repeat(L.chapterText + 1), imageUrl: "" }] }) }));
  check("Texto de capítulo demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ history: h({ moments: many(L.moments + 1, (i) => ({ imageUrl: `https://example.com/${i}.webp`, caption: "" })) }) }));
  check("Más fotos que el tope: 400", r.status === 400, r.body?.error);
  r = await put(full({ characters: many(L.characters + 1, (i) => `https://example.com/c${i}.webp`) }));
  check("Más personajes que el tope: 400", r.status === 400, r.body?.error);
  for (const bad of ["javascript:alert(1)", "data:text/html;base64,AAAA", "ftp://x/y.png", "sin-barra.png"]) {
    r = await put(full({ history: h({ moments: [{ imageUrl: bad, caption: "" }] }) }));
    check(`Foto inválida (${bad.slice(0, 12)}) en fotos: 400`, r.status === 400, r.body?.error);
  }
  r = await put(full({ history: h({ chapters: [{ label: "", title: "t", text: "", imageUrl: "javascript:1" }] }) }));
  check("Foto inválida en un capítulo: 400", r.status === 400, r.body?.error);
  r = await put(full({ about: { ...full().about, imageUrl: "data:image/png;base64,AA" } }));
  check("Foto de Quiénes somos inválida: 400", r.status === 400, r.body?.error);
  r = await put(full({ closing: { ...full().closing, imageUrl: "javascript:1" } }));
  check("Imagen del cierre inválida: 400", r.status === 400, r.body?.error);
  r = await put(full({ characters: ["javascript:1"] }));
  check("Personaje inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ history: h({ moments: [{ imageUrl: 123, caption: "" }] }) }));
  check("Foto que no es texto: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, accentColor: "rojo" } }));
  check("Color inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, darkColor: "#12" } }));
  check("Color corto inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, headingFont: "comic-sans" } }));
  check("Tipografía inexistente: 400", r.status === 400, r.body?.error);
  r = await put(full({ about: { ...full().about, tone: "rosa" } }));
  check("Fondo de sección inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ history: h({ chapters: "no" }) }));
  check("Capítulos que no son una lista: 400", r.status === 400, r.body?.error);
  r = await admin(adminGet, a.id);
  check("Nada de lo rechazado pisó lo guardado", r.body.content.history.chapters.length === 2 && r.body.content.welcome.headline === "Bienvenido" && r.body.title === "Club zz");

  // ===== 3. Guardar y leer ===================================================================================
  r = await put(full({ tagline: "  Bajada zz  " }), { title: "  Club zz  " });
  check("Guardar: 200 y recorta espacios", r.status === 200 && r.body.title === "Club zz" && r.body.content.tagline === "Bajada zz", JSON.stringify(r.body).slice(0, 200));
  r = await admin(adminGet, a.id);
  check("Leer: devuelve lo guardado, el slug y Fidelización inactiva", r.status === 200 && r.body.enabled === true && r.body.content.history.chapters.length === 2 && r.body.content.style.headingFont === "oswald" && r.body.slug === a.slug && r.body.loyaltyActive === false, JSON.stringify(r.body).slice(0, 200));
  check("Leer: trae las imágenes del pie de la carta como personajes por defecto", r.body.footerCharacters?.length === 2 && r.body.brandColor === "#de4a44", JSON.stringify(r.body.footerCharacters));
  check("Interruptor prendido pero sin Fidelización: no se muestra", !(await isClubEnabled(a.id)));
  r = await admin(adminGet, b.id);
  check("Otro local (sin la integración): 409, no ve lo de A", r.status === 409);
  await activateIntegration(b.id, "club", { billingStartsAt: null });
  r = await admin(adminGet, b.id);
  check("Otro local con la integración: arranca con los valores por defecto y apagado", r.status === 200 && r.body.enabled === false && r.body.title === "" && r.body.content.history.chapters.length === 0 && r.body.content.welcome.headline === "Bienvenido al Club" && r.body.content.access.enabled === true, JSON.stringify(r.body).slice(0, 200));
  r = await put(full({ history: h({ moments: [{ imageUrl: "/uploads/b.webp", caption: "B" }, { imageUrl: "https://example.com/a.webp", caption: "A" }] }) }));
  check("Reordenar las fotos se guarda en ese orden", r.status === 200 && r.body.content.history.moments[0].caption === "B");
  r = await put(full({ history: h({ chapters: [], moments: [] }), characters: [] }));
  check("Vaciar capítulos, fotos y personajes: 200", r.status === 200 && r.body.content.history.chapters.length === 0 && r.body.content.history.moments.length === 0 && r.body.content.characters.length === 0);
  r = await put(full({ access: { ...full().access, enabled: false }, about: { ...full().about, enabled: false }, closing: { ...full().closing, enabled: false } }));
  check("Se pueden apagar accesos, Quiénes somos y cierre", r.status === 200 && r.body.content.access.enabled === false && r.body.content.about.enabled === false && r.body.content.closing.enabled === false);
  r = await put({ ...full(), junk: "x".repeat(5000), welcome: { ...full().welcome, extra: 1 } });
  check("Campos desconocidos se descartan al guardar", r.status === 200 && !("junk" in r.body.content) && !("extra" in r.body.content.welcome));
  const stored = await prisma.clubSettings.findUnique({ where: { tenantId: a.id } });
  check("Lo guardado en la base no trae los campos desconocidos y lleva la versión 2", !JSON.stringify(stored?.content).includes("junk") && (stored?.content as { version?: number }).version === CLUB_CONTENT_VERSION);
  await put(full());

  // Unidad: lectura tolerante, texto limpio y colores
  const garbage = normalizeClubContent({ welcome: 5, history: { chapters: "x", moments: [null, 7, { imageUrl: "javascript:1" }] }, style: { accentColor: "no", headingFont: "zzz" }, characters: ["javascript:1", "/ok.png"] });
  check("Lectura tolerante: basura no rompe y queda lo válido", garbage.history.chapters.length === 0 && garbage.history.moments.length === 0 && garbage.style.accentColor === "" && garbage.style.headingFont === "" && garbage.characters.length === 1 && garbage.welcome.headline === "Bienvenido al Club");
  const md = plainClubText("## NUESTRA HISTORIA — ROWLY’S\n\n**Rowly’s** nació en _Venado Tuerto_.\n\n- uno\n* dos\n> cita\n[link](http://x.com) `code`\n---\n\n\n\nfin");
  check("Texto limpio: sin ##, **, _, `, enlaces ni viñetas de Markdown", !/#|\*\*|`|\]\(|^\s*[-*] /m.test(md) && md.startsWith("NUESTRA HISTORIA — ROWLY’S") && md.includes("Rowly’s nació en Venado Tuerto.") && md.includes("• uno") && md.includes("• dos") && md.includes("link code") && !md.includes("\n\n\n"), JSON.stringify(md));
  check("Texto limpio: un texto normal queda igual", plainClubText("Somos Rowly’s. Nacimos en Venado Tuerto, con una idea clara: sándwiches diferentes.") === "Somos Rowly’s. Nacimos en Venado Tuerto, con una idea clara: sándwiches diferentes.");
  check("Texto limpio: un guion o asterisco suelto en medio de una frase no se toca", plainClubText("Carne - desmechada 5*3 y a_b") === "Carne - desmechada 5*3 y a_b");
  const legacy = resolveClubContent({}, "## Historia vieja\n\nTexto", ["/uploads/x.webp", "javascript:1"]);
  check("Lo guardado antes (texto + galería) se ve como Quiénes somos y fotos, sin el título con ## y sin símbolos", legacy.about.text === "Texto" && legacy.history.moments.length === 1 && legacy.history.moments[0].imageUrl === "/uploads/x.webp", JSON.stringify(legacy.about.text));
  const longP2 = "Segundo párrafo largo. ".repeat(30).trim();
  const legacyLong = resolveClubContent({}, "## NUESTRA HISTORIA — ROWLY’S\n\nPrimero.\n\n" + longP2 + "\n\nTercero.\n\nCuarto.", []);
  check("Texto viejo largo: solo los 2 primeros párrafos, sin cortar a la mitad ni mostrar el título", legacyLong.about.text === "Primero.\n\n" + longP2 && !legacyLong.about.text.includes("Tercero") && !legacyLong.about.text.includes("NUESTRA HISTORIA"), legacyLong.about.text.slice(0, 80));
  const legacyNoHeading = resolveClubContent({}, "Sin título. Un solo párrafo.", []);
  check("Texto viejo sin título: queda tal cual", legacyNoHeading.about.text === "Sin título. Un solo párrafo.");
  const v1 = resolveClubContent({ version: 1, tagline: "T", intro: { tone: "light", eyebrow: "E", headline: "H1", text: "Texto largo", imageUrl: "/i.webp" }, timeline: { tone: "dark", title: "Hist", items: [{ year: "2019", title: "Hito", text: "x", imageUrl: "" }] }, moments: { title: "Fotos", items: [{ imageUrl: "/m.webp", caption: "c" }] }, closing: { enabled: false, tone: "light", title: "Fin", text: "", buttonLabel: "Pedir" }, characters: ["/p.png"], style: { accentColor: "#112233" } }, "", []);
  check("Primera versión de la landing: se acomoda en la estructura nueva sin perder nada", v1.tagline === "T" && v1.welcome.headline === "H1" && v1.welcome.tone === "light" && v1.about.text === "Texto largo" && v1.about.imageUrl === "/i.webp" && v1.history.chapters[0].label === "2019" && v1.history.chapters[0].title === "Hito" && v1.history.moments[0].caption === "c" && v1.history.momentsTitle === "Fotos" && v1.closing.enabled === false && v1.closing.buttonLabel === "Pedir" && v1.characters[0] === "/p.png" && v1.style.accentColor === "#112233");
  const tc = clubToneColors(defaultClubContent().style, "#de4a44");
  check("Colores: texto negro sobre el rojo de Rowlys, blanco sobre oscuro", readableOn("#de4a44") === "#111111" && tc.accent.fg === "#111111" && tc.dark.fg === "#ffffff" && tc.light.fg === "#111111" && tc.dark.highlight === "#de4a44");
  check("Colores: el local puede pisarlos", clubToneColors({ ...defaultClubContent().style, darkColor: "#201010", lightColor: "#f5efe6" }, "#de4a44").dark.bg === "#201010");

  // ===== 3a. Orden y visibilidad de las secciones del Inicio ==================================================
  const defaults = defaultClubContent();
  check("Por defecto: orden de siempre con las 7 secciones y todo prendido", defaults.order.join() === "welcome,access,next,favorites,about,world,closing" && defaults.welcome.enabled && defaults.access.enabled && defaults.about.enabled && defaults.closing.enabled);
  check("Por defecto: Inicio luminoso (ninguna sección arranca en fondo oscuro)", [defaults.welcome.tone, defaults.access.tone, defaults.about.tone, defaults.closing.tone].every((t) => t !== "dark"));
  check("Lo guardado sin orden (versiones anteriores) toma el orden de siempre", normalizeClubContent({ welcome: { headline: "H" } }).order.join() === "welcome,access,next,favorites,about,world,closing");
  check("Un orden guardado se respeta", normalizeClubContent({ order: ["closing", "world", "about", "favorites", "next", "access", "welcome"] }).order.join() === "closing,world,about,favorites,next,access,welcome");
  const partial = normalizeClubContent({ order: ["about", "welcome"] }).order;
  check("Un orden incompleto se completa sin repetir ni perder ninguna", partial.length === 7 && new Set(partial).size === 7 && partial.indexOf("about") < partial.indexOf("welcome"), partial.join());
  check("Una sección que falta se ubica detrás de la que la precede por defecto", normalizeClubContent({ order: ["about", "closing", "welcome"] }).order.join() === "about,world,closing,welcome,access,next,favorites");
  check("Portada: los personajes animados vienen prendidos por defecto", defaults.welcome.animated === true && normalizeClubContent({ welcome: { headline: "H" } }).welcome.animated === true);
  check("Portada: la animación apagada se respeta", normalizeClubContent({ welcome: { animated: false } }).welcome.animated === false);
  check("Portada: un valor que no es sí/no vuelve al de siempre (prendido)", normalizeClubContent({ welcome: { animated: "no" } }).welcome.animated === true && normalizeClubContent({ welcome: { animated: 0 } }).welcome.animated === true);
  check("Portada: lo guardado antes de la animación sigue prendido", resolveClubContent({ version: CLUB_CONTENT_VERSION, welcome: { headline: "H" } }, "", []).welcome.animated === true);
  r = await put(full({ welcome: { ...full().welcome, animated: false } }));
  check("Portada: guardar con la animación apagada se conserva", r.status === 200 && r.body.content.welcome.animated === false, r.body?.error);
  r = await put(full({ welcome: { ...full().welcome, animated: true } }));
  check("Portada: y se puede volver a prender", r.status === 200 && r.body.content.welcome.animated === true, r.body?.error);
  check("Cinta: por defecto no hay cinta ni color propio", defaults.welcome.ribbon === "" && defaults.closing.ribbon === "" && defaults.style.ribbonColor === "");
  check("Cinta: se lee la frase de la bienvenida y del cierre, y el color", (() => { const n = normalizeClubContent({ welcome: { ribbon: "LET'S GET PULLED" }, closing: { ribbon: "ROWLY'S" }, style: { ribbonColor: "#127035" } }); return n.welcome.ribbon === "LET'S GET PULLED" && n.closing.ribbon === "ROWLY'S" && n.style.ribbonColor === "#127035"; })());
  check("Cinta: lo que no es texto o color válido se descarta", (() => { const n = normalizeClubContent({ welcome: { ribbon: 5 }, closing: { ribbon: null }, style: { ribbonColor: "verde" } }); return n.welcome.ribbon === "" && n.closing.ribbon === "" && n.style.ribbonColor === ""; })());
  r = await put(full({ welcome: { ...full().welcome, ribbon: "x".repeat(L.ribbon + 1) } }));
  check("Cinta de la bienvenida demasiado larga: 400", r.status === 400, r.body?.error);
  r = await put(full({ closing: { ...full().closing, ribbon: "x".repeat(L.ribbon + 1) } }));
  check("Cinta del cierre demasiado larga: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, ribbonColor: "verde" } }));
  check("Color de la cinta inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ welcome: { ...full().welcome, ribbon: "LET'S GET PULLED" }, closing: { ...full().closing, ribbon: "ROWLY'S" }, style: { ...full().style, ribbonColor: "#127035" } }));
  check("Guardar las cintas y su color: 200 y se conservan", r.status === 200 && r.body.content.welcome.ribbon === "LET'S GET PULLED" && r.body.content.closing.ribbon === "ROWLY'S" && r.body.content.style.ribbonColor === "#127035", r.body?.error);
  check("Trama: por defecto es lisa; solo se acepta 'grid' y el resto se descarta", defaults.style.pattern === "" && normalizeClubContent({ style: { pattern: "grid" } }).style.pattern === "grid" && normalizeClubContent({ style: { pattern: "rayas" } }).style.pattern === "" && normalizeClubContent({ style: { pattern: 7 } }).style.pattern === "");
  r = await put(full({ style: { ...full().style, pattern: "rayas" } }));
  check("Trama inválida: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, pattern: "grid" } }));
  check("Guardar la grilla: 200 y se conserva", r.status === 200 && r.body.content.style.pattern === "grid", r.body?.error);
  check("Estilo retro: por defecto es clásico; se acepta 'retro' y 'diamonds', el resto se descarta", defaults.style.look === "" && normalizeClubContent({ style: { look: "retro", pattern: "diamonds" } }).style.look === "retro" && normalizeClubContent({ style: { look: "retro", pattern: "diamonds" } }).style.pattern === "diamonds" && normalizeClubContent({ style: { look: "futurista" } }).style.look === "" && normalizeClubContent({ style: { look: 3 } }).style.look === "");
  r = await put(full({ style: { ...full().style, look: "futurista" } }));
  check("Estilo general inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, look: "retro", pattern: "diamonds" } }));
  check("Guardar estilo retro y enrejado: 200 y se conservan", r.status === 200 && r.body.content.style.look === "retro" && r.body.content.style.pattern === "diamonds", r.body?.error);
  const dirtyOrder = normalizeClubContent({ order: ["zzz", 5, "about", "about", null, "welcome"] }).order;
  check("Orden con basura y repetidos: se descarta lo inválido y quedan las 7 secciones", dirtyOrder.length === 7 && new Set(dirtyOrder).size === 7 && dirtyOrder.indexOf("about") < dirtyOrder.indexOf("welcome"), dirtyOrder.join());
  r = await put(full({ order: ["closing", "welcome", "access", "next", "favorites", "about", "world"], welcome: { ...full().welcome, enabled: false } }));
  check("Guardar un orden nuevo y apagar la Bienvenida: 200 y se conserva", r.status === 200 && r.body.content.order.join() === "closing,welcome,access,next,favorites,about,world" && r.body.content.welcome.enabled === false, r.body?.error);
  r = await admin(adminGet, a.id);
  check("Leer devuelve el orden y la Bienvenida apagada", r.body.content.order.join() === "closing,welcome,access,next,favorites,about,world" && r.body.content.welcome.enabled === false);
  const pubOrder = await getPreviewClub(a.id, "A");
  check("La página lee el mismo orden", pubOrder.content.order.join() === "closing,welcome,access,next,favorites,about,world" && pubOrder.content.welcome.enabled === false);
  r = await put(full({ order: ["welcome", "welcome", "access", "next", "favorites", "about", "world"] }));
  check("Orden con una sección repetida: 400", r.status === 400, r.body?.error);
  r = await put(full({ order: ["welcome", "inventada"] }));
  check("Orden con una sección que no existe: 400", r.status === 400, r.body?.error);
  r = await put(full({ order: "welcome" }));
  check("Orden que no es una lista: 400", r.status === 400, r.body?.error);
  r = await put(full({ welcome: { ...full().welcome, tone: "rosa" } }));
  check("Fondo inválido en la Bienvenida: 400", r.status === 400, r.body?.error);
  r = await admin(adminGet, a.id);
  check("Nada de lo rechazado pisó el orden guardado", r.body.content.order.join() === "closing,welcome,access,next,favorites,about,world");
  await put(full());

  // ===== 3a2. Próximo beneficio: la sección y cómo se cuenta el avance =======================================
  r = await put(full({ next: { enabled: true, tone: "accent", title: "x".repeat(L.headline + 1), characterUrl: "" } }));
  check("Próximo beneficio: título demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ next: { enabled: true, tone: "accent", title: "Tu avance", characterUrl: "javascript:1" } }));
  check("Próximo beneficio: personaje inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ next: { enabled: true, tone: "rosa", title: "Tu avance", characterUrl: "" } }));
  check("Próximo beneficio: fondo inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ next: { enabled: false, tone: "light", title: "Tu avance", characterUrl: "https://example.com/p.png", extra: 1 } }));
  check("Próximo beneficio: se guarda apagado, con su fondo, título y personaje (y descarta lo desconocido)", r.status === 200 && r.body.content.next.enabled === false && r.body.content.next.tone === "light" && r.body.content.next.title === "Tu avance" && r.body.content.next.characterUrl === "https://example.com/p.png" && !("extra" in r.body.content.next), r.body?.error);
  check("Próximo beneficio: por defecto arranca prendido, con fondo de la marca y sin personaje propio", defaults.next.enabled && defaults.next.tone === "accent" && defaults.next.characterUrl === "");
  check("Próximo beneficio: un Club ya guardado sin esta sección la recibe prendida y después de Accesos", normalizeClubContent({ order: ["welcome", "access", "about", "closing"] }).order.join() === "welcome,access,next,favorites,about,world,closing" && normalizeClubContent({ welcome: {} }).next.enabled === true);
  await put(full());

  const prog = (over: Record<string, unknown>) => ({ id: "p1", name: "Prog", type: "AMOUNT", goal: 10_000, minPurchase: 0, rewardType: "FIXED", rewardValue: 8_000, minRedeem: 0, validDays: 30, enabledDays: [], repeatable: false, ...over }) as any;
  const earnP = prog({});
  const buys = prog({ id: "p2", name: "Compras", type: "PURCHASES", goal: 5, rewardValue: 5_000 });
  const noMe = { progress: [], pending: [], rewards: [] as any[] };
  check("Avance: sin programas es un estado vacío", pickNextBenefit([], noMe).state === "empty" && pickNextBenefit([], null).state === "empty");
  const g = pickNextBenefit([earnP], null);
  check("Avance: sin sesión no se inventa un avance (ni porcentaje ni saldo)", g.state === "guest" && g.pct === 0 && g.earned === 0);
  check("Avance: con sesión pero sin saldo, estado de arranque", pickNextBenefit([earnP], noMe).state === "start");
  const n1 = pickNextBenefit([earnP], { ...noMe, progress: [{ programId: "p1", value: 6_200, completed: false }] });
  check("Avance: 6.200 gastados de 10.000 con premio de 80 coins son 49,6 de 80 coins, 62% y faltan 30,4 coins", n1.state === "progress" && earnedText(earnP, n1.earned) === "49,6" && goalText(earnP, n1.goal) === "80 coins" && Math.round(n1.pct) === 62 && missingText(earnP, n1.earned, n1.goal) === "faltan 30,4 coins", `${earnedText(earnP, n1.earned)} / ${goalText(earnP, n1.goal)} / ${n1.pct} / ${missingText(earnP, n1.earned, n1.goal)}`);
  const n2 = pickNextBenefit([earnP], { ...noMe, progress: [{ programId: "p1", value: 6_200, completed: false }], pending: [{ programId: "p1", value: 99_999 }] });
  check("Avance: lo pendiente nunca pasa de lo que falta para la meta", n2.pct + n2.pendingPct <= 100.0001 && n2.pendingUnits <= n2.goal - n2.earned + 0.0001, `${n2.pct} + ${n2.pendingPct}`);
  const n3 = pickNextBenefit([buys], { ...noMe, progress: [{ programId: "p2", value: 4, completed: false }] });
  check("Avance: por compras, 4 de 5 compras y falta 1 compra", earnedText(buys, n3.earned) === "4" && goalText(buys, n3.goal) === "5 compras" && missingText(buys, n3.earned, n3.goal) === "falta 1 compra");
  const n4 = pickNextBenefit([buys], { ...noMe, progress: [{ programId: "p2", value: 3, completed: false }] });
  check("Avance: por compras, faltan 2 compras", missingText(buys, n4.earned, n4.goal) === "faltan 2 compras");
  check("Avance: lo que falta se redondea hacia arriba, nunca se promete de menos", missingText(earnP, 4_999, 8_000) === "faltan 30,1 coins" && missingText(earnP, 7_900, 8_000) === "falta 1 coin", missingText(earnP, 4_999, 8_000) + " / " + missingText(earnP, 7_900, 8_000));
  const reward = (over: Record<string, unknown> = {}) => ({ id: "r1", programId: "p1", surpriseId: null, programName: "Prog", rewardType: "FIXED", rewardValue: 8_000, minRedeem: 0, enabledDays: [], issuedAt: "", expiresAt: "", state: "AVAILABLE", usedAt: null, discountAmount: null, cancelReason: null, ...over }) as any;
  const u = pickNextBenefit([earnP], { ...noMe, rewards: [reward()] });
  check("Premio desbloqueado: con un beneficio disponible la barra va completa y dice cuánto tiene", u.state === "unlocked" && u.pct === 100 && u.rewardLabel === "80 coins", u.rewardLabel ?? "");
  check("Premio desbloqueado: un premio sorpresa no cuenta como avance del programa", pickNextBenefit([earnP], { ...noMe, rewards: [reward({ programId: null, surpriseId: "s1" })] }).state === "start");
  check("Premio usado o vencido: no es 'desbloqueado'", pickNextBenefit([earnP], { ...noMe, rewards: [reward({ state: "USED" })] }).state === "start");
  const dn = pickNextBenefit([buys], { ...noMe, progress: [{ programId: "p2", value: 5, completed: true }] });
  check("Programa completado (y sin premio por usar): estado de completado", dn.state === "done" && dn.pct === 100);
  const closest = pickNextBenefit([earnP, buys], { ...noMe, progress: [{ programId: "p1", value: 1_000, completed: false }, { programId: "p2", value: 4, completed: false }] });
  check("Con varios programas muestra el más cercano a completarse", closest.program?.id === "p2");
  check("Movimientos: se escriben en coins y compras, sin tope", movementText({ id: "1", kind: "EARN", amount: 1, programId: "p2", orderNumber: 7, createdAt: "" }, [buys]) === "Sumaste 1 compra" && movementText({ id: "2", kind: "EARN", amount: 2_500, programId: "p1", orderNumber: 7, createdAt: "" }, [earnP]) === "Sumaste 20 coins" && movementText({ id: "3", kind: "ISSUE", amount: 8_000, programId: "p1", orderNumber: null, createdAt: "" }, [earnP]) === "Desbloqueaste 80 coins" && movementText({ id: "4", kind: "REDEEM", amount: 2_500, programId: "p1", orderNumber: null, createdAt: "" }, [earnP]).includes("25 coins") && movementText({ id: "5", kind: "REVERSAL", amount: 1, programId: "p2", orderNumber: null, createdAt: "" }, [buys]).startsWith("Se anuló"), movementText({ id: "2", kind: "EARN", amount: 2_500, programId: "p1", orderNumber: 7, createdAt: "" }, [earnP]));
  check("Movimientos: de un programa que ya no está se escribe sin inventar", movementText({ id: "6", kind: "EARN", amount: 1, programId: "viejo", orderNumber: null, createdAt: "" }, [earnP]) === "Sumaste progreso");
  check("Aviso al sumar: coins y compras", gainedText(earnP, 450) === "¡Sumaste 4,5 coins!" && gainedText(buys, 1) === "¡Sumaste 1 compra!" && gainedText(buys, 2) === "¡Sumaste 2 compras!");

  // ===== 3a3. Favoritos, Mundo del local y accesibilidad (validaciones y lógica) =========================
  const PID = (n: number) => "prod" + String(n).padStart(8, "0");
  const fav = (productIds: unknown, over: Record<string, unknown> = {}) => ({ enabled: true, tone: "light", title: "Favoritos", productIds, ...over });
  r = await put(full({ favorites: fav([PID(1), PID(2)]) }));
  check("Favoritos: se guardan los productos elegidos en su orden", r.status === 200 && r.body.content.favorites.productIds.join() === PID(1) + "," + PID(2), r.body?.error);
  r = await put(full({ favorites: fav(many(L.favorites + 1, (i) => PID(i))) }));
  check("Favoritos: más de " + L.favorites + ": 400", r.status === 400, r.body?.error);
  r = await put(full({ favorites: fav([PID(1), PID(1)]) }));
  check("Favoritos: un producto repetido: 400", r.status === 400, r.body?.error);
  r = await put(full({ favorites: fav(["../x"]) }));
  check("Favoritos: un id con símbolos: 400", r.status === 400, r.body?.error);
  r = await put(full({ favorites: fav("no es lista") }));
  check("Favoritos: que no sea una lista: 400", r.status === 400, r.body?.error);
  r = await put(full({ favorites: fav([], { title: "x".repeat(L.headline + 1) }) }));
  check("Favoritos: título demasiado largo: 400", r.status === 400, r.body?.error);
  check("Favoritos: lectura tolerante descarta lo inválido y repetidos", normalizeClubContent({ favorites: { productIds: [PID(1), "x", PID(1), 5, PID(2)] } }).favorites.productIds.join() === PID(1) + "," + PID(2));

  const menuFixture = (): any[] => [
    {
      id: "c1", name: "C", order: 1,
      products: [
        { id: PID(1), name: "Uno", description: "Desc uno", price: 1000, discountPrice: 800, imageUrl: "/a.webp", available: true, variants: [] },
        { id: PID(2), name: "Dos", description: null, price: 500, discountPrice: null, imageUrl: null, available: false, variants: [] },
        { id: PID(3), name: "Tres", description: "x", price: 900, discountPrice: null, imageUrl: null, available: true, variants: [{ id: "v1", name: "S", price: 900, active: true }, { id: "v2", name: "D", price: 1400, active: true }, { id: "v3", name: "T", price: 100, active: false }] },
      ],
    },
  ];
  const resolved = resolveClubFavorites(menuFixture(), [PID(3), PID(2), PID(1), PID(9)]);
  check("Favoritos resueltos: respeta el orden y saltea lo no disponible o inexistente", resolved.map((f) => f.id).join() === PID(3) + "," + PID(1), resolved.map((f) => f.id).join());
  check("Favoritos resueltos: precio vigente, descuento y 'desde' por variantes (solo las activas)", resolved[1].price === 1000 && resolved[1].discountPrice === 800 && resolved[1].fromPrice === false && resolved[0].price === 900 && resolved[0].fromPrice === true && resolved[0].discountPrice === null);

  const mundo = (over: Record<string, unknown> = {}) => ({ enabled: true, tone: "accent", title: "Mundo", text: "", characters: [], news: [], photosTitle: "", photos: [], ...over });
  const noticia = (over: Record<string, unknown> = {}) => ({ title: "Novedad", text: "Texto", imageUrl: "", publishAt: "2026-01-15", status: "published", buttonLabel: "Ver", linkUrl: "/mi-local/menu", ...over });
  r = await put(full({ world: mundo({ characters: [{ name: "Rowly", text: "Ficha", imageUrl: "/p.png" }], news: [noticia()], photos: [{ imageUrl: "/f.webp", caption: "Foto" }] }) }));
  check("Mundo del local: se guardan personajes, novedades y fotos", r.status === 200 && r.body.content.world.characters[0].name === "Rowly" && r.body.content.world.news[0].publishAt === "2026-01-15" && r.body.content.world.photos.length === 1, r.body?.error);
  r = await put(full({ world: mundo({ characters: many(L.worldCharacters + 1, () => ({ name: "x", text: "", imageUrl: "" })) }) }));
  check("Mundo del local: demasiados personajes: 400", r.status === 400, r.body?.error);
  r = await put(full({ world: mundo({ characters: [{ name: "x".repeat(L.characterName + 1), text: "", imageUrl: "" }] }) }));
  check("Mundo del local: nombre de personaje largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ world: mundo({ characters: [{ name: "a", text: "x".repeat(L.characterText + 1), imageUrl: "" }] }) }));
  check("Mundo del local: ficha demasiado larga: 400", r.status === 400, r.body?.error);
  r = await put(full({ world: mundo({ characters: [{ name: "a", text: "", imageUrl: "javascript:1" }] }) }));
  check("Mundo del local: imagen de personaje inválida: 400", r.status === 400, r.body?.error);
  r = await put(full({ world: mundo({ news: many(L.worldNews + 1, () => noticia()) }) }));
  check("Mundo del local: demasiadas novedades: 400", r.status === 400, r.body?.error);
  for (const [label, bad] of [["fecha inventada", { publishAt: "2026-02-31" }], ["fecha con otro formato", { publishAt: "15/01/2026" }], ["estado inexistente", { status: "oculta" }], ["enlace javascript", { linkUrl: "javascript:alert(1)" }], ["enlace a otro sitio sin protocolo", { linkUrl: "//malo.com" }], ["enlace http sin cifrar", { linkUrl: "http://malo.com" }], ["título largo", { title: "x".repeat(L.newsTitle + 1) }], ["texto largo", { text: "x".repeat(L.newsText + 1) }], ["imagen inválida", { imageUrl: "data:image/png;base64,AA" }]] as [string, Record<string, unknown>][]) {
    r = await put(full({ world: mundo({ news: [noticia(bad)] }) }));
    check("Novedad con " + label + ": 400", r.status === 400, r.body?.error);
  }
  r = await put(full({ world: mundo({ photos: [{ imageUrl: "javascript:1", caption: "" }] }) }));
  check("Mundo del local: foto inválida: 400", r.status === 400, r.body?.error);
  check("Enlaces válidos: una página del sitio o https", isClubLinkUrl("/mi-local/menu") && isClubLinkUrl("https://instagram.com/rowlys") && !isClubLinkUrl("") && !isClubLinkUrl("mailto:a@b.co") && !isClubLinkUrl("//x.com"));
  check("Fechas válidas: solo AAAA-MM-DD reales", isClubDate("2026-10-30") && !isClubDate("2026-13-01") && !isClubDate("2026-2-3") && !isClubDate(20261030));
  const hoy = "2026-10-30";
  check("Novedad: publicada sin fecha o con fecha pasada se ve; borrador y futura no", isClubNewsLive({ status: "published", publishAt: "" }, hoy) && isClubNewsLive({ status: "published", publishAt: hoy }, hoy) && isClubNewsLive({ status: "published", publishAt: "2026-01-01" }, hoy) && !isClubNewsLive({ status: "published", publishAt: "2026-10-31" }, hoy) && !isClubNewsLive({ status: "draft", publishAt: "" }, hoy));
  const gar = normalizeClubContent({ world: { news: [{ title: "T", linkUrl: "javascript:1", buttonLabel: "Ir", status: "rara", publishAt: "mañana" }] } }).world.news[0];
  check("Lectura tolerante de novedades: enlace malo, fecha mala y estado raro se acomodan", gar.linkUrl === "" && gar.buttonLabel === "" && gar.publishAt === "" && gar.status === "published");
  check("Novedades y personajes vacíos se descartan al leer", normalizeClubContent({ world: { news: [{}, { title: "ok" }], characters: [{}, { name: "a" }] } }).world.news.length === 1 && normalizeClubContent({ world: { characters: [{}, { name: "a" }] } }).world.characters.length === 1);

  r = await put(full({ about: { ...full().about, imageAlt: "Descripción de la foto" }, history: h({ chapters: [{ label: "", title: "Cap", text: "", imageUrl: "/c.webp", imageAlt: "Una cocina chica" }] }) }));
  check("Accesibilidad: la descripción de la foto de Quiénes somos y de un capítulo se guarda", r.status === 200 && r.body.content.about.imageAlt === "Descripción de la foto" && r.body.content.history.chapters[0].imageAlt === "Una cocina chica", r.body?.error);
  r = await put(full({ about: { ...full().about, imageAlt: "x".repeat(L.alt + 1) } }));
  check("Accesibilidad: descripción de foto demasiado larga: 400", r.status === 400, r.body?.error);
  const tcAccent = clubToneColors(defaultClubContent().style, "#de4a44");
  const alphaOf = (c: string) => Number(c.match(/,([\d.]+)\)$/)?.[1]);
  check("Accesibilidad: el texto secundario sobre el color de la marca es más firme que sobre fondo claro", alphaOf(tcAccent.accent.muted) > alphaOf(tcAccent.light.muted));
  await put(full());

  // Eventos de uso: lo que se acepta y lo que no
  check("Evento: apertura de una sección conocida", JSON.stringify(parseClubEvent({ type: "section_open", target: "favorites" })) === JSON.stringify({ type: "section_open", target: "favorites" }) && parseClubEvent({ type: "section_open", target: "coins" }) !== null);
  check("Evento: sección que no existe o producto inválido se rechazan", parseClubEvent({ type: "section_open", target: "inventada" }) === null && parseClubEvent({ type: "product_click", target: "x" }) === null && parseClubEvent({ type: "product_click", target: "../etc" }) === null);
  check("Evento: tipos desconocidos o basura se rechazan", parseClubEvent({ type: "robar" }) === null && parseClubEvent(null) === null && parseClubEvent("x") === null && parseClubEvent({ type: 5 }) === null);
  check("Evento: los que no llevan destino lo ignoran (no se guarda texto libre)", parseClubEvent({ type: "order_start", target: "dato personal 11 5555-5555" })?.target === "");

  // ===== 3b. Video de fondo (banner y cierre)===============================================================
  for (const bad of ["javascript:alert(1).mp4", "https://example.com/y.png", "https://example.com/y.mp4.exe", "/uploads/a.mov", "sin-barra.mp4", "data:video/mp4;base64,AAAA", 123]) {
    r = await put(full({ banner: { videoUrl: bad } }));
    check(`Video del banner inválido (${String(bad).slice(0, 18)}): 400`, r.status === 400, r.body?.error);
  }
  r = await put(full({ closing: { ...full().closing, videoUrl: "https://example.com/y.avi" } }));
  check("Video del cierre inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ banner: { videoUrl: "https://abc.public.blob.vercel-storage.com/club/x/video-1.mp4" }, closing: { ...full().closing, videoUrl: "/uploads/cierre.webm?v=2" } }));
  check("Videos .mp4 (https) y .webm (ruta del sitio, con parámetro): 200 y se guardan", r.status === 200 && r.body.content.banner.videoUrl.endsWith("video-1.mp4") && r.body.content.closing.videoUrl === "/uploads/cierre.webm?v=2", JSON.stringify(r.body?.content?.banner));
  r = await admin(adminGet, a.id);
  check("El panel recibe los videos guardados", r.body.content.banner.videoUrl.endsWith("video-1.mp4") && r.body.content.closing.videoUrl.endsWith("cierre.webm?v=2"));
  r = await put(full());
  check("Sin video: queda vacío (la imagen es la que se ve)", r.status === 200 && r.body.content.banner.videoUrl === "" && r.body.content.closing.videoUrl === "");
  check("Contenido por defecto y de la primera versión: sin video", defaultClubContent().banner.videoUrl === "" && resolveClubContent({ version: 1, intro: {} }, "", []).banner.videoUrl === "" && resolveClubContent({}, "x", []).closing.videoUrl === "");

  // Ruta de subida: permisos y límites del permiso de subida directa.
  const noInt = await prisma.tenant.create({ data: { slug: `zz-club-d-${stamp}`, name: "zz club D", settings: { create: { storeName: "Local D" } } } });
  tenantIds.push(noInt.id);
  const vup = async (method: "GET" | "POST", tenantId: string, opts: { role?: string; json?: unknown; form?: FormData } = {}) => {
    const res = await videoRoute[method](
      new Request("http://x/api/admin/club/video-upload", {
        method,
        headers: { "x-tenant-id": tenantId, "x-user-name": "zz-tester", "x-user-role": opts.role ?? "MANAGER", ...(opts.json !== undefined ? { "content-type": "application/json" } : {}) },
        body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.form,
      })
    );
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const prevToken = process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  r = await vup("GET", a.id);
  check("Subida: sin almacenamiento Blob usa el camino chico y trae la carpeta del local y los límites", r.status === 200 && r.body.direct === false && r.body.prefix === `club/${a.id}/` && r.body.maxBytes === CLUB_VIDEO.maxBytes && r.body.maxSeconds === CLUB_VIDEO.maxSeconds, JSON.stringify(r.body));
  check("Subida: cocina recibe 403", (await vup("GET", a.id, { role: "KITCHEN" })).status === 403 && (await vup("POST", a.id, { role: "KITCHEN", json: {} })).status === 403);
  check("Subida: un local sin la integración del Club recibe 409", (await vup("GET", noInt.id)).status === 409 && (await vup("POST", noInt.id, { json: {} })).status === 409);
  r = await vup("POST", a.id, { json: { type: "blob.generate-client-token", payload: { pathname: `club/${a.id}/v.mp4`, multipart: false, clientPayload: null } } });
  check("Subida directa sin almacenamiento Blob: 400", r.status === 400, r.body?.error);

  const tinyWebm = (type = "video/webm", size = 2048) => {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array(size)], { type }), "demo.webm");
    return fd;
  };
  r = await vup("POST", a.id, { form: tinyWebm() });
  check("Camino chico (sin Blob): un .webm se guarda y devuelve su ruta", r.status === 201 && /^\/uploads\/club-video-.+\.webm$/.test(r.body?.url), JSON.stringify(r.body));
  if (r.body?.url) await fs.rm(`public${r.body.url}`, { force: true });
  r = await vup("POST", a.id, { form: tinyWebm("video/quicktime") });
  check("Camino chico: un formato que no es .mp4/.webm: 400", r.status === 400, r.body?.error);
  r = await vup("POST", a.id, { form: tinyWebm("video/webm", CLUB_VIDEO.maxBytes + 1) });
  check("Camino chico: un video que pasa el tope de peso: 400", r.status === 400, r.body?.error);
  r = await vup("POST", a.id, { form: new FormData() });
  check("Camino chico: sin archivo: 400", r.status === 400, r.body?.error);

  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_zzstore123_zzsecretzzsecretzzsecret";
  r = await vup("GET", a.id);
  check("Con Blob configurado: la subida es directa", r.status === 200 && r.body.direct === true);
  r = await vup("POST", a.id, { form: tinyWebm() });
  check("Con Blob configurado: el camino chico no se usa (400)", r.status === 400, r.body?.error);
  const ask = (pathname: string, tenantId = a.id) => vup("POST", tenantId, { json: { type: "blob.generate-client-token", payload: { pathname, multipart: false, clientPayload: null } } });
  r = await ask(`club/${a.id}/mi-video.mp4`);
  const decoded = r.body?.clientToken ? getPayloadFromClientToken(r.body.clientToken) : null;
  check("Permiso de subida: se emite para una ruta propia del local", r.status === 200 && r.body.type === "blob.generate-client-token" && !!r.body.clientToken, JSON.stringify(r.body).slice(0, 120));
  check("Permiso de subida: limitado a 15 MB y a .mp4/.webm, y con nombre único", decoded?.maximumSizeInBytes === CLUB_VIDEO.maxBytes && JSON.stringify(decoded?.allowedContentTypes) === JSON.stringify(["video/mp4", "video/webm"]) && decoded?.addRandomSuffix === true, JSON.stringify(decoded));
  check("Permiso de subida: no se emite para la carpeta de otro local", (await ask(`club/${b.id}/mi-video.mp4`)).status === 400);
  check("Permiso de subida: no se emite fuera de club/", (await ask("productos/mi-video.mp4")).status === 400 && (await ask("mi-video.mp4")).status === 400);
  check("Permiso de subida: no se emite con ../", (await ask(`club/${a.id}/../${b.id}/v.mp4`)).status === 400);
  check("Permiso de subida: no se emite para otras extensiones", (await ask(`club/${a.id}/v.exe`)).status === 400 && (await ask(`club/${a.id}/v.mp4.html`)).status === 400 && (await ask(`club/${a.id}/v.png`)).status === 400);
  r = await vup("POST", a.id, { json: "texto" });
  check("Pedido de subida con cuerpo inválido: 400", r.status === 400, r.body?.error);
  if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = prevToken;

  // ===== 4. Con Fidelización activa: el Club se muestra ======================================================
  await activateIntegration(a.id, "loyalty", { billingStartsAt: null });
  check("Club + Fidelización + interruptor: se muestra", await isClubEnabled(a.id));
  s = await pub(settingsRoute, a.slug);
  check("La carta ofrece el Club", s.body?.clubEnabled === true);
  const program = await prisma.loyaltyProgram.create({
    data: { tenantId: a.id, name: "Programa zz", type: "PURCHASES", goal: 5, rewardType: "FIXED", rewardValue: 5000 },
  });
  let c = await pub(publicGet, a.slug);
  check("Club público: 200 con marca, contenido y programas", c.status === 200 && c.body.title === "Club zz" && c.body.content.welcome.headline === "Bienvenido" && c.body.content.history.chapters.length === 2 && c.body.content.closing.title === "De casa a nuestro propio local." && c.body.programs.length === 1 && c.body.storeName === "Local A" && c.body.instagramHandle === "@zzlocal", c.text.slice(0, 200));
  check("Club público: personajes del Club", c.body.characters.length === 1 && c.body.characters[0] === "https://example.com/c.webp");
  check("Club público: color de la marca de Personalización", c.body.accent === "#de4a44", c.body.accent);
  check("Club público: no trae datos de clientes ni de pedidos", !/customer|orders|email/i.test(Object.keys(c.body).join(",")));
  await put(full({ characters: [] }));
  c = await pub(publicGet, a.slug);
  check("Sin personajes propios: usa las imágenes del pie de la carta (derecha primero)", c.body.characters.length === 2 && c.body.characters[0] === "/uploads/pie-der.webp" && c.body.characters[1] === "/uploads/pie-izq.webp" && c.body.footerCharacters.length === 2, JSON.stringify(c.body.characters));
  await put(full());
  check("Otro local: su Club no se muestra (sin Fidelización)", (await pub(publicGet, b.slug)).status === 404);

  // Vista previa: no exige que el Club esté publicado, pero sí la integración, y es del propio local.
  await put(full(), { enabled: false });
  check("Club apagado: el público no lo ve", !(await isClubEnabled(a.id)));
  const prev = await getPreviewClub(a.id, "zz");
  check("Vista previa con el Club apagado: igual trae el contenido guardado", prev.content.welcome.headline === "Bienvenido" && prev.title === "Club zz" && prev.accent === "#de4a44");
  const prevB = await getPreviewClub(b.id, "zz");
  check("Vista previa de otro local: no trae lo del local A", prevB.content.welcome.headline === "Bienvenido al Club" && prevB.title === "");
  await put(full());

  // Un Club publicado antes de la landing (texto + galería, sin contenido) sigue viéndose igual.
  const old = await prisma.tenant.create({ data: { slug: `zz-club-c-${stamp}`, name: "zz club C", settings: { create: { storeName: "Local C" } } } });
  tenantIds.push(old.id);
  await activateIntegration(old.id, "club", { billingStartsAt: null });
  await activateIntegration(old.id, "loyalty", { billingStartsAt: null });
  await prisma.clubSettings.create({ data: { tenantId: old.id, enabled: true, title: "Club viejo", story: "## NUESTRA HISTORIA\n\nHistoria de siempre", gallery: ["https://example.com/g1.webp", "https://example.com/g2.webp"] } });
  c = await pub(publicGet, old.slug);
  check("Club anterior a la landing: se ve su texto (sin ##) y sus fotos", c.status === 200 && c.body.content.about.text === "Historia de siempre" && c.body.content.history.moments.length === 2, c.text.slice(0, 160));
  check("Club anterior: la vista de historia tiene qué mostrar (fotos)", c.body.content.history.moments.length === 2);
  r = await admin(adminGet, old.id);
  check("Club anterior: el panel lo muestra para editar", r.status === 200 && r.body.content.about.text.includes("Historia de siempre") && r.body.content.history.moments.length === 2);
  r = await admin(adminPut, old.id, { body: { enabled: true, title: "Club viejo", content: { ...r.body.content, tagline: "Nueva" } } });
  c = await pub(publicGet, old.slug);
  check("Al guardar la landing, se conserva lo anterior y se suma lo nuevo", r.status === 200 && c.body.content.tagline === "Nueva" && c.body.content.about.text.includes("Historia de siempre") && c.body.content.history.moments.length === 2);
  const raw = await prisma.clubSettings.findUnique({ where: { tenantId: old.id } });
  check("Lo de antes (story, gallery) no se borra de la base", raw?.story.includes("Historia de siempre") === true && (raw?.gallery as string[]).length === 2);

  // ===== 4b. Favoritos reales, novedades públicas y eventos de uso =========================================
  const cat = await prisma.category.create({ data: { tenantId: a.id, name: "zz cat", order: 1 } });
  const pOk = await prisma.product.create({ data: { tenantId: a.id, categoryId: cat.id, name: "zz Sandwich", description: "Carne desmechada", price: 4000, discountPrice: 3500, available: true } });
  const pOff = await prisma.product.create({ data: { tenantId: a.id, categoryId: cat.id, name: "zz Apagado", price: 3000, available: false } });
  const otherCat = await prisma.category.create({ data: { tenantId: b.id, name: "zz cat b", order: 1 } });
  const pOther = await prisma.product.create({ data: { tenantId: b.id, categoryId: otherCat.id, name: "zz Del otro local", price: 100, available: true } });
  const todayAr = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  const ayer = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const manana = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  r = await put(
    full({
      favorites: fav([pOff.id, pOk.id, pOther.id]),
      world: mundo({ news: [noticia({ title: "Publicada ayer", publishAt: ayer }), noticia({ title: "Sin fecha", publishAt: "" }), noticia({ title: "Borrador", status: "draft", publishAt: "" }), noticia({ title: "Programada", publishAt: manana })] }),
    })
  );
  check("Favoritos con productos de otro local y desactivados: se guarda (el filtro es al mostrar)", r.status === 200, r.body?.error);
  c = await pub(publicGet, a.slug);
  check("Club público: los favoritos salen con el catálogo de hoy, sin lo desactivado ni lo de otro local", c.status === 200 && c.body.favorites?.length === 1 && c.body.favorites[0].id === pOk.id && c.body.favorites[0].price === 4000 && c.body.favorites[0].discountPrice === 3500 && c.body.favorites[0].description === "Carne desmechada", JSON.stringify(c.body.favorites));
  check("Club público: las novedades borrador o programadas no salen del servidor", c.body.content.world.news.map((n: any) => n.title).join() === "Publicada ayer,Sin fecha" && !c.text.includes("Borrador") && !c.text.includes("Programada"), c.body.content.world.news.map((n: any) => n.title).join());
  const prevAll = await getPreviewClub(a.id, "A");
  check("Vista previa del panel: trae todas las novedades (para armarlas antes de publicarlas)", prevAll.content.world.news.length === 4);
  await prisma.product.update({ where: { id: pOk.id }, data: { available: false } });
  c = await pub(publicGet, a.slug);
  check("Un favorito que se desactiva deja de mostrarse solo", c.body.favorites.length === 0);
  await prisma.product.update({ where: { id: pOk.id }, data: { available: true } });
  r = await put(full({ favorites: fav([pOk.id], { enabled: false }) }));
  c = await pub(publicGet, a.slug);
  check("Con Favoritos apagado no se consulta ni se muestra nada", c.body.favorites.length === 0);

  r = await admin(productsGet, a.id);
  check("Panel: lista los productos del local (nombre, categoría, precio y si se ve), sin los de otros", r.status === 200 && r.body.length === 2 && r.body.some((p: any) => p.id === pOk.id && p.category === "zz cat" && p.available === true) && r.body.some((p: any) => p.id === pOff.id && p.available === false) && !JSON.stringify(r.body).includes(pOther.id));
  check("Cocina: la lista de productos del Club da 403", (await admin(productsGet, a.id, { role: "KITCHEN" })).status === 403);
  check("Cocina: las estadísticas del Club dan 403", (await admin(statsGet, a.id, { role: "KITCHEN" })).status === 403);

  const ev = (body: unknown, ip = "10.1.1.1") => pub(eventRoute, a.slug, body, ip);
  check("Evento por la API: uno válido responde 204 sin cuerpo", (await ev({ type: "section_open", target: "next" })).status === 204);
  check("Evento por la API: uno inválido responde 400", (await ev({ type: "section_open", target: "zzz" })).status === 400 && (await ev({ type: "x" })).status === 400);
  check("Evento por la API: Club de un local sin Club prendido no registra (204)", (await pub(eventRoute, b.slug, { type: "order_start" })).status === 204);
  await ev({ type: "product_click", target: pOk.id });
  await ev({ type: "product_click", target: pOk.id });
  await ev({ type: "rewards_visit" });
  await ev({ type: "order_start" });
  await ev({ type: "reward_use" });
  const stats = await getClubStats(a.id, 30);
  if (stats.available) {
    check("Estadísticas: cuenta secciones, premios, pedidos y premios elegidos", stats.sections.next === 1 && stats.rewardsVisits === 1 && stats.orderStarts === 1 && stats.rewardUses === 1, JSON.stringify(stats));
    check("Estadísticas: favoritos más tocados con su nombre", stats.topProducts[0]?.id === pOk.id && stats.topProducts[0].count === 2 && stats.topProducts[0].name === "zz Sandwich");
    const evRow = await prisma.clubEvent.findFirst({ where: { tenantId: a.id } });
    check("Los eventos no guardan nada personal (solo local, tipo, destino y momento)", !!evRow && Object.keys(evRow).sort().join() === "createdAt,id,target,tenantId,type");
    check("Estadísticas de otro local: no ven lo de este", (await getClubStats(b.id, 30)).sections.next === undefined);
    r = await admin(statsGet, a.id);
    check("Panel: la ruta de estadísticas responde con las cifras", r.status === 200 && r.body.available === true && r.body.orderStarts === 1);
  } else {
    check("Estadísticas: sin la tabla ClubEvent todavía, devuelven 'no disponible' sin romper nada (falta prisma db push)", stats.available === false && (await admin(statsGet, a.id)).body.available === false);
  }
  await prisma.product.deleteMany({ where: { id: { in: [pOk.id, pOff.id, pOther.id] } } });
  await put(full());

  // ===== 5. Zona privada =====================================================================================
  const email = `ana-${stamp}@example.com`;
  const phone = "5491100000001";
  const ana = await prisma.customer.create({ data: { tenantId: a.id, phone, firstName: "Ana", lastName: "Z", email } });
  const otro = await prisma.customer.create({ data: { tenantId: a.id, phone: "5491100000002", firstName: "Otro", lastName: "Z", email: `otro-${stamp}@example.com` } });
  const deB = await prisma.customer.create({ data: { tenantId: b.id, phone, firstName: "AnaB", lastName: "Z", email } });

  let seq = 0;
  const makeOrder = (tenantId: string, customerId: string, over: Record<string, unknown> = {}) =>
    prisma.order.create({
      data: {
        tenantId,
        customerId,
        number: ++seq,
        numberPeriod: `2026-10-${++periodNumber}`,
        orderType: "DELIVERY",
        customerFirstName: "Ana",
        customerLastName: "Z",
        customerPhone: phone,
        customerEmail: email,
        deliveryAddress: "Calle Secreta 123",
        total: 10_000,
        status: "DELIVERED",
        deliveredAt: new Date(),
        ...over,
      } as never,
    });
  for (let i = 0; i < 25; i++) {
    await makeOrder(a.id, ana.id, { total: 1000 + i, createdAt: new Date(Date.now() - (30 - i) * 60_000), ...(i === 24 ? { loyaltyDiscount: 5000, loyaltyProgramName: "Programa zz" } : {}) });
  }
  await makeOrder(a.id, otro.id, { total: 777_777 });
  await makeOrder(b.id, deB.id, { total: 888_888 });
  await prisma.loyaltyReward.create({
    data: { programId: program.id, customerId: ana.id, programName: "Programa zz", rewardType: "FIXED", rewardValue: 5000, expiresAt: new Date(Date.now() + 86_400_000 * 10) },
  });

  // Movimientos de Fidelización: 10 de suma, uno desbloqueado, uno usado, uno anulado (no se muestra) y uno de otro cliente.
  const orderForTx = await makeOrder(a.id, ana.id, { total: 4321, createdAt: new Date(Date.now() - 5 * 3_600_000) });
  const tx = (customerId: string, type: string, amount: number, over: Record<string, unknown> = {}) =>
    prisma.loyaltyTransaction.create({ data: { tenantId: a.id, customerId, programId: program.id, type, amount, ...over } as never });
  for (let i = 0; i < 10; i++) await tx(ana.id, "EARN", 1, { createdAt: new Date(Date.now() - (60 - i) * 60_000), orderId: i === 9 ? orderForTx.id : null });
  await tx(ana.id, "ISSUE", 5000, { note: "Ciclo 1 completo", createdAt: new Date(Date.now() - 30 * 60_000) });
  await tx(ana.id, "REDEEM", 2500, { createdAt: new Date(Date.now() - 20 * 60_000) });
  await tx(ana.id, "CANCEL", 5000, { note: "Anulado por Juan (gerente)", createdAt: new Date(Date.now() - 10 * 60_000) });
  await tx(otro.id, "EARN", 1, { note: "del otro cliente" });

  c = await pub(meRoute, a.slug, { phone, email });
  check("Movimientos: solo los últimos 8 de suma, anulación, desbloqueo y uso", c.body.movements?.length === 8 && c.body.movements.every((m: any) => ["EARN", "REVERSAL", "ISSUE", "REDEEM"].includes(m.kind)), String(c.body.movements?.length));
  check("Movimientos: el más nuevo primero y con el número del pedido que lo generó", c.body.movements?.[0]?.kind === "REDEEM" && c.body.movements.some((m: any) => m.orderNumber === orderForTx.number), JSON.stringify(c.body.movements?.[0]));
  check("Movimientos: solo los del cliente, sin notas internas ni quién los hizo", !/Juan|del otro cliente|Ciclo 1|note/.test(JSON.stringify(c.body.movements)) && Object.keys(c.body.movements[0]).sort().join() === "amount,createdAt,id,kind,orderNumber,programId");
  c = await pub(meRoute, a.slug, { phone, email });
  check("Identificarse con teléfono + email: 200",c.status === 200 && c.body.firstName === "Ana", c.text.slice(0, 200));
  check("Trae el premio disponible", c.body.rewards?.some((x: any) => x.state === "AVAILABLE" && x.rewardValue === 5000));
  check("Mis compras: solo las últimas 20", c.body.orders?.length === 20, String(c.body.orders?.length));
  check("Mis compras: la más nueva primero", c.body.orders?.[0]?.total === 1024 && c.body.orders[0].rewardName === "Programa zz", JSON.stringify(c.body.orders?.[0]));
  check("Mis compras: no incluye pedidos de otros clientes", !c.text.includes("777777") && !c.text.includes("888888"));
  check("Mis compras: no filtra dirección, teléfono ni email del pedido", !/Calle Secreta|customerPhone|customerEmail|deliveryAddress/.test(c.text));
  const keys = Object.keys(c.body.orders?.[0] ?? {}).sort().join(",");
  check("Mis compras: solo número, fecha, total, estado y beneficio", keys === "createdAt,id,number,rewardName,status,total", keys);

  c = await pub(meRoute, a.slug, { phone, email: email.toUpperCase() + " " });
  check("El email no distingue mayúsculas ni espacios", c.status === 200);
  c = await pub(meRoute, a.slug, { phone: "+54 9 11 0000-0001", email });
  check("El teléfono acepta distintos formatos", c.status === 200);
  c = await pub(meRoute, a.slug, { phone: "", email });
  check("Sin teléfono: 400", c.status === 400);
  c = await pub(meRoute, b.slug, { phone, email });
  check("Teléfono + email de otro local: no entra (404 el Club de B no está activo)", c.status === 404);

  // Freno de intentos: el mismo que "Mis beneficios".
  const ip = "10.9.9.9";
  let last = 0;
  for (let i = 0; i < 7; i++) last = (await pub(meRoute, a.slug, { phone: "5491100000002", email: "mal@example.com" }, ip)).status;
  check("Probar emails incorrectos termina en bloqueo (429)", last === 429, String(last));
  c = await pub(meRoute, a.slug, { phone: "5491100000002", email: `otro-${stamp}@example.com` }, ip);
  check("Bloqueado, ni los datos correctos pasan", c.status === 429, String(c.status));
  c = await pub(meRoute, a.slug, { phone, email }, "10.0.0.77");
  check("El bloqueo de un teléfono no afecta a otro cliente", c.status === 200);

  // ===== 6. Las integraciones se apagan solas ================================================================
  await prisma.tenantIntegration.update({
    where: { tenantId_integrationKey: { tenantId: a.id, integrationKey: "loyalty" } },
    data: { status: "INACTIVE", activeUntil: new Date() },
  });
  check("Sin Fidelización el Club deja de mostrarse", !(await isClubEnabled(a.id)));
  check("Sin Fidelización: el Club público da 404", (await pub(publicGet, a.slug)).status === 404);
  check("Sin Fidelización: la zona privada da 404", (await pub(meRoute, a.slug, { phone, email })).status === 404);
  s = await pub(settingsRoute, a.slug);
  check("Sin Fidelización: la carta no ofrece el Club", s.body?.clubEnabled === false);
  await activateIntegration(a.id, "loyalty", { billingStartsAt: null });
  check("Al volver Fidelización, el Club vuelve con su contenido", (await isClubEnabled(a.id)) && (await pub(publicGet, a.slug)).body?.title === "Club zz");
  await prisma.tenantIntegration.update({
    where: { tenantId_integrationKey: { tenantId: a.id, integrationKey: "club" } },
    data: { status: "INACTIVE", activeUntil: new Date() },
  });
  check("Dado de baja el Club: no se muestra", !(await isClubEnabled(a.id)));
  r = await admin(adminGet, a.id);
  check("Dado de baja el Club: el panel responde 409", r.status === 409);
  await activateIntegration(a.id, "club", { billingStartsAt: null });
  r = await admin(adminGet, a.id);
  check("Al reactivarlo, el contenido se conserva", r.status === 200 && r.body.title === "Club zz" && r.body.content.history.chapters.length === 2);
  r = await admin(adminPut, a.id, { body: { enabled: false, title: "Club zz", content: full() } });
  check("Interruptor apagado: la carta vuelve al 'Mis beneficios' de siempre", r.status === 200 && !(await isClubEnabled(a.id)) && (await pub(settingsRoute, a.slug)).body?.clubEnabled === false);

  // ===== 7. Borrar un local borra su Club ====================================================================
  const before = await prisma.clubSettings.count({ where: { tenantId: { in: [a.id, b.id] } } });
  check("Hay Club guardado del local A", before >= 1);
} catch (e) {
  failed++;
  console.error("EXCEPCIÓN", e);
} finally {
  for (const id of tenantIds) {
    await prisma.tenant.delete({ where: { id } }).catch((e) => console.error("no se pudo borrar", id, e.message));
  }
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-club-" } } });
  const orphan = await prisma.clubSettings.count({ where: { tenantId: { in: tenantIds } } });
  check("Limpieza: no quedan locales ni Club de prueba", left === 0 && orphan === 0, `locales=${left} club=${orphan}`);
  console.log(failed === 0 ? `\nTODO OK (${results.length} chequeos)` : `\n${failed} FALLARON de ${results.length}`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
