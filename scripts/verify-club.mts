import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { clubGate, getPreviewClub, isClubEnabled } from "../src/lib/club";
import { GET as adminGet, PUT as adminPut } from "../src/app/api/admin/club/route";
import { GET as publicGet } from "../src/app/api/[tenant]/club/route";
import { POST as meRoute } from "../src/app/api/[tenant]/club/me/route";
import { GET as settingsRoute } from "../src/app/api/[tenant]/settings/route";
import {
  CLUB_CONTENT_VERSION,
  CLUB_LIMITS,
  CLUB_TITLE_MAX,
  clubToneColors,
  defaultClubContent,
  normalizeClubContent,
  plainClubText,
  readableOn,
  resolveClubContent,
} from "../src/lib/club-shared";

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

  c = await pub(meRoute, a.slug, { phone, email });
  check("Identificarse con teléfono + email: 200", c.status === 200 && c.body.firstName === "Ana", c.text.slice(0, 200));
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
