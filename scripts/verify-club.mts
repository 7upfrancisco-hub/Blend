import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { clubGate, isClubEnabled } from "../src/lib/club";
import { GET as adminGet, PUT as adminPut } from "../src/app/api/admin/club/route";
import { GET as publicGet } from "../src/app/api/[tenant]/club/route";
import { POST as meRoute } from "../src/app/api/[tenant]/club/me/route";
import { GET as settingsRoute } from "../src/app/api/[tenant]/settings/route";
import {
  CLUB_LIMITS,
  CLUB_TITLE_MAX,
  clubToneColors,
  defaultClubContent,
  normalizeClubContent,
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
    intro: { tone: "dark", eyebrow: "Desde 2019", headline: "Hecho a fuego", text: "Nuestra historia", imageUrl: "/uploads/a.webp" },
    timeline: {
      tone: "light",
      title: "Historia",
      items: [
        { year: "2019", title: "Abrimos", text: "Primer local", imageUrl: "" },
        { year: "2022", title: "Crecimos", text: "Segundo local", imageUrl: "https://example.com/t.webp" },
      ],
    },
    moments: { tone: "accent", title: "Fotos", items: [{ imageUrl: "https://example.com/a.webp", caption: "Uno" }, { imageUrl: "/uploads/b.webp", caption: "" }] },
    benefits: { enabled: true, tone: "dark", title: "Pedí, sumá y ganá", text: "Texto", items: [{ title: "Sumá", text: "coins" }] },
    closing: { enabled: true, tone: "accent", title: "¿Te preparamos algo?", text: "", buttonLabel: "Volver a pedir" },
    characters: ["https://example.com/c.webp"],
    style: { accentColor: "#de4a44", darkColor: "", lightColor: "", headingFont: "oswald" },
    ...over,
  });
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
  r = await admin(adminPut, a.id, { body: "no es json" as never });
  check("Cuerpo roto: 400", r.status === 400, r.body?.error);
  r = await put(full({ tagline: "x".repeat(L.tagline + 1) }));
  check("Bajada demasiado larga: 400", r.status === 400, r.body?.error);
  r = await put(full({ intro: { ...full().intro, text: "x".repeat(L.text + 1) } }));
  check("Texto de introducción demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ timeline: { ...full().timeline, items: many(L.timelineItems + 1, () => ({ year: "1", title: "t", text: "", imageUrl: "" })) } }));
  check("Más hitos que el tope: 400", r.status === 400, r.body?.error);
  r = await put(full({ timeline: { ...full().timeline, items: [{ year: "x".repeat(L.year + 1), title: "", text: "", imageUrl: "" }] } }));
  check("Año demasiado largo: 400", r.status === 400, r.body?.error);
  r = await put(full({ moments: { ...full().moments, items: many(L.moments + 1, (i) => ({ imageUrl: `https://example.com/${i}.webp`, caption: "" })) } }));
  check("Más fotos que el tope: 400", r.status === 400, r.body?.error);
  r = await put(full({ characters: many(L.characters + 1, (i) => `https://example.com/c${i}.webp`) }));
  check("Más personajes que el tope: 400", r.status === 400, r.body?.error);
  r = await put(full({ benefits: { ...full().benefits, items: many(L.benefitItems + 1, () => ({ title: "t", text: "" })) } }));
  check("Más beneficios que el tope: 400", r.status === 400, r.body?.error);
  for (const bad of ["javascript:alert(1)", "data:text/html;base64,AAAA", "ftp://x/y.png", "sin-barra.png"]) {
    r = await put(full({ moments: { ...full().moments, items: [{ imageUrl: bad, caption: "" }] } }));
    check(`Foto inválida (${bad.slice(0, 12)}) en fotos: 400`, r.status === 400, r.body?.error);
  }
  r = await put(full({ timeline: { ...full().timeline, items: [{ year: "", title: "t", text: "", imageUrl: "javascript:1" }] } }));
  check("Foto inválida en la línea de tiempo: 400", r.status === 400, r.body?.error);
  r = await put(full({ characters: ["javascript:1"] }));
  check("Personaje inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ intro: { ...full().intro, imageUrl: "data:image/png;base64,AA" } }));
  check("Foto de introducción inválida: 400", r.status === 400, r.body?.error);
  r = await put(full({ moments: { ...full().moments, items: [{ imageUrl: 123, caption: "" }] } }));
  check("Foto que no es texto: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, accentColor: "rojo" } }));
  check("Color inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, darkColor: "#12" } }));
  check("Color corto inválido: 400", r.status === 400, r.body?.error);
  r = await put(full({ style: { ...full().style, headingFont: "comic-sans" } }));
  check("Tipografía inexistente: 400", r.status === 400, r.body?.error);
  r = await put(full({ intro: { ...full().intro, tone: "rosa" } }));
  check("Fondo de sección inválido: 400", r.status === 400, r.body?.error);
  r = await admin(adminGet, a.id);
  check("Nada de lo rechazado pisó lo guardado", r.body.content.timeline.items.length === 2 && r.body.content.intro.headline === "Hecho a fuego" && r.body.title === "Club zz");

  // ===== 3. Guardar y leer ===================================================================================
  r = await put(full({ tagline: "  Bajada zz  " }), { title: "  Club zz  " });
  check("Guardar: 200 y recorta espacios", r.status === 200 && r.body.title === "Club zz" && r.body.content.tagline === "Bajada zz", JSON.stringify(r.body).slice(0, 200));
  r = await admin(adminGet, a.id);
  check("Leer: devuelve lo guardado, el slug y Fidelización inactiva", r.status === 200 && r.body.enabled === true && r.body.content.timeline.items.length === 2 && r.body.content.style.headingFont === "oswald" && r.body.slug === a.slug && r.body.loyaltyActive === false, JSON.stringify(r.body).slice(0, 200));
  check("Leer: trae las imágenes del pie de la carta como personajes por defecto", r.body.footerCharacters?.length === 2 && r.body.brandColor === "#de4a44", JSON.stringify(r.body.footerCharacters));
  check("Interruptor prendido pero sin Fidelización: no se muestra", !(await isClubEnabled(a.id)));
  r = await admin(adminGet, b.id);
  check("Otro local (sin la integración): 409, no ve lo de A", r.status === 409);
  await activateIntegration(b.id, "club", { billingStartsAt: null });
  r = await admin(adminGet, b.id);
  check("Otro local con la integración: arranca con los valores por defecto y apagado", r.status === 200 && r.body.enabled === false && r.body.title === "" && r.body.content.timeline.items.length === 0 && r.body.content.benefits.items.length === 3, JSON.stringify(r.body).slice(0, 200));
  r = await put(full({ moments: { ...full().moments, items: [{ imageUrl: "/uploads/b.webp", caption: "B" }, { imageUrl: "https://example.com/a.webp", caption: "A" }] } }));
  check("Reordenar las fotos se guarda en ese orden", r.status === 200 && r.body.content.moments.items[0].caption === "B");
  r = await put(full({ timeline: { ...full().timeline, items: [] }, moments: { ...full().moments, items: [] }, characters: [] }));
  check("Vaciar línea de tiempo, fotos y personajes: 200", r.status === 200 && r.body.content.timeline.items.length === 0 && r.body.content.moments.items.length === 0 && r.body.content.characters.length === 0);
  r = await put(full({ benefits: { ...full().benefits, items: [] } }));
  check("Beneficios sin tarjetas se respeta (no vuelve a los sugeridos)", r.status === 200 && r.body.content.benefits.items.length === 0);
  r = await put({ ...full(), junk: "x".repeat(5000), intro: { ...full().intro, extra: 1 } });
  check("Campos desconocidos se descartan al guardar", r.status === 200 && !("junk" in r.body.content) && !("extra" in r.body.content.intro));
  const stored = await prisma.clubSettings.findUnique({ where: { tenantId: a.id } });
  check("Lo guardado en la base no trae los campos desconocidos", !JSON.stringify(stored?.content).includes("junk") && (stored?.content as { version?: number }).version === 1);
  await put(full());

  // Unidad: lectura tolerante y colores
  const garbage = normalizeClubContent({ intro: 5, timeline: { items: "x" }, moments: { items: [null, 7, { imageUrl: "javascript:1" }] }, style: { accentColor: "no", headingFont: "zzz" }, characters: ["javascript:1", "/ok.png"] });
  check("Lectura tolerante: basura no rompe y queda lo válido", garbage.timeline.items.length === 0 && garbage.moments.items.length === 0 && garbage.style.accentColor === "" && garbage.style.headingFont === "" && garbage.characters.length === 1 && garbage.benefits.items.length === 3);
  const legacy = resolveClubContent({}, "Historia vieja", ["/uploads/x.webp", "javascript:1"]);
  check("Lo guardado antes (texto + galería) se ve como introducción y fotos", legacy.intro.text === "Historia vieja" && legacy.moments.items.length === 1 && legacy.moments.items[0].imageUrl === "/uploads/x.webp");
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
  check("Club público: 200 con marca, contenido de la landing y programas", c.status === 200 && c.body.title === "Club zz" && c.body.content.intro.headline === "Hecho a fuego" && c.body.content.timeline.items.length === 2 && c.body.programs.length === 1 && c.body.storeName === "Local A" && c.body.instagramHandle === "@zzlocal", c.text.slice(0, 200));
  check("Club público: personajes del Club", c.body.characters.length === 1 && c.body.characters[0] === "https://example.com/c.webp");
  check("Club público: color de la marca de Personalización", c.body.accent === "#de4a44", c.body.accent);
  check("Club público: no trae datos de clientes ni de pedidos", !/customer|orders|email/i.test(Object.keys(c.body).join(",")));
  await put(full({ characters: [] }));
  c = await pub(publicGet, a.slug);
  check("Sin personajes propios: usa las imágenes del pie de la carta (derecha primero)", c.body.characters.length === 2 && c.body.characters[0] === "/uploads/pie-der.webp" && c.body.characters[1] === "/uploads/pie-izq.webp", JSON.stringify(c.body.characters));
  await put(full());
  check("Otro local: su Club no se muestra (sin Fidelización)", (await pub(publicGet, b.slug)).status === 404);

  // Un Club publicado antes de la landing (texto + galería, sin contenido) sigue viéndose igual.
  const old = await prisma.tenant.create({ data: { slug: `zz-club-c-${stamp}`, name: "zz club C", settings: { create: { storeName: "Local C" } } } });
  tenantIds.push(old.id);
  await activateIntegration(old.id, "club", { billingStartsAt: null });
  await activateIntegration(old.id, "loyalty", { billingStartsAt: null });
  await prisma.clubSettings.create({ data: { tenantId: old.id, enabled: true, title: "Club viejo", story: "Historia de siempre", gallery: ["https://example.com/g1.webp", "https://example.com/g2.webp"] } });
  c = await pub(publicGet, old.slug);
  check("Club anterior a la landing: se ve su texto y sus fotos", c.status === 200 && c.body.content.intro.text === "Historia de siempre" && c.body.content.moments.items.length === 2, c.text.slice(0, 160));
  r = await admin(adminGet, old.id);
  check("Club anterior: el panel lo muestra para editar", r.status === 200 && r.body.content.intro.text === "Historia de siempre" && r.body.content.moments.items.length === 2);
  r = await admin(adminPut, old.id, { body: { enabled: true, title: "Club viejo", content: { ...r.body.content, tagline: "Nueva" } } });
  c = await pub(publicGet, old.slug);
  check("Al guardar la landing, se conserva lo anterior y se suma lo nuevo", r.status === 200 && c.body.content.tagline === "Nueva" && c.body.content.intro.text === "Historia de siempre" && c.body.content.moments.items.length === 2);
  const raw = await prisma.clubSettings.findUnique({ where: { tenantId: old.id } });
  check("Lo de antes (story, gallery) no se borra de la base", raw?.story === "Historia de siempre" && (raw?.gallery as string[]).length === 2);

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
  check("Al reactivarlo, el contenido se conserva", r.status === 200 && r.body.title === "Club zz" && r.body.content.timeline.items.length === 2);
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
