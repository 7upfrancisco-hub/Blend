import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import { clubGate, isClubEnabled } from "../src/lib/club";
import { GET as adminGet, PUT as adminPut } from "../src/app/api/admin/club/route";
import { GET as publicGet } from "../src/app/api/[tenant]/club/route";
import { POST as meRoute } from "../src/app/api/[tenant]/club/me/route";
import { GET as settingsRoute } from "../src/app/api/[tenant]/settings/route";
import { CLUB_GALLERY_MAX, CLUB_STORY_MAX, CLUB_TITLE_MAX } from "../src/lib/club-shared";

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
    data: { slug: `zz-club-a-${stamp}`, name: "zz club A", settings: { create: { storeName: "Local A", instagramHandle: "@zzlocal" } } },
  });
  const b = await prisma.tenant.create({
    data: { slug: `zz-club-b-${stamp}`, name: "zz club B", settings: { create: { storeName: "Local B" } } },
  });
  tenantIds.push(a.id, b.id);

  // ===== 1. Puerta: hacen falta las dos integraciones y el interruptor ======================================
  check("Sin integraciones: la puerta del panel responde 409", (await clubGate(a.id))?.status === 409);
  check("Sin integraciones: GET del panel 409", (await admin(adminGet, a.id)).status === 409);
  check("Sin integraciones: PUT del panel 409", (await admin(adminPut, a.id, { body: { enabled: true, title: "", story: "", gallery: [] } })).status === 409);
  check("Sin integraciones: el Club público da 404", (await pub(publicGet, a.slug)).status === 404);
  check("Sin integraciones: la zona privada da 404", (await pub(meRoute, a.slug, { phone: "1", email: "a@b.co" })).status === 404);
  let s = await pub(settingsRoute, a.slug);
  check("Sin integraciones: la carta no ofrece el Club", s.body?.clubEnabled === false);

  await activateIntegration(a.id, "club", { billingStartsAt: null });
  check("Con el Club (sin Fidelización): la puerta del panel se abre", (await clubGate(a.id)) === null);
  check("Con el Club y sin Fidelización ni interruptor: no se muestra", !(await isClubEnabled(a.id)));

  // El gerente solo: la cocina recibe 403 aunque llegue hasta la ruta.
  check("Cocina: GET del panel 403", (await admin(adminGet, a.id, { role: "KITCHEN" })).status === 403);
  check("Cocina: PUT del panel 403", (await admin(adminPut, a.id, { role: "KITCHEN", body: { enabled: true, title: "", story: "", gallery: [] } })).status === 403);

  // ===== 2. Validaciones del contenido =======================================================================
  const ok = { enabled: true, title: "Club zz", story: "Nuestra historia", gallery: ["https://example.com/a.webp", "/uploads/b.webp"] };
  let r = await admin(adminPut, a.id, { body: { ...ok, enabled: undefined } });
  check("Sin el interruptor: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { ...ok, title: "x".repeat(CLUB_TITLE_MAX + 1) } });
  check("Título demasiado largo: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { ...ok, story: "x".repeat(CLUB_STORY_MAX + 1) } });
  check("Historia demasiado larga: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { ...ok, gallery: Array.from({ length: CLUB_GALLERY_MAX + 1 }, (_, i) => `https://example.com/${i}.webp`) } });
  check("Galería con más fotos que el tope: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { ...ok, gallery: ["javascript:alert(1)"] } });
  check("Foto con javascript: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { ...ok, gallery: ["data:text/html;base64,AAAA"] } });
  check("Foto con data: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: { ...ok, gallery: [123] } });
  check("Foto que no es texto: 400", r.status === 400, r.body?.error);
  r = await admin(adminPut, a.id, { body: "no es json" as never });
  check("Cuerpo roto: 400", r.status === 400, r.body?.error);
  check("Nada de lo rechazado se guardó", (await prisma.clubSettings.count({ where: { tenantId: a.id } })) === 0);

  // ===== 3. Guardar y leer ===================================================================================
  r = await admin(adminPut, a.id, { body: { ...ok, title: "  Club zz  ", story: "  Nuestra historia  " } });
  check("Guardar: 200 y recorta espacios", r.status === 200 && r.body.title === "Club zz" && r.body.story === "Nuestra historia", JSON.stringify(r.body));
  r = await admin(adminGet, a.id);
  check("Leer: devuelve lo guardado, el slug y Fidelización inactiva", r.status === 200 && r.body.enabled === true && r.body.gallery.length === 2 && r.body.slug === a.slug && r.body.loyaltyActive === false, JSON.stringify(r.body));
  check("Interruptor prendido pero sin Fidelización: no se muestra", !(await isClubEnabled(a.id)));
  r = await admin(adminGet, b.id);
  check("Otro local (sin la integración): 409, no ve lo de A", r.status === 409);
  await activateIntegration(b.id, "club", { billingStartsAt: null });
  r = await admin(adminGet, b.id);
  check("Otro local con la integración: arranca vacío y apagado", r.status === 200 && r.body.enabled === false && r.body.title === "" && r.body.gallery.length === 0, JSON.stringify(r.body));
  r = await admin(adminPut, a.id, { body: { ...ok, gallery: ["/uploads/b.webp", "https://example.com/a.webp"] } });
  check("Reordenar la galería se guarda en ese orden", r.status === 200 && r.body.gallery[0] === "/uploads/b.webp");
  r = await admin(adminPut, a.id, { body: { ...ok, gallery: [] } });
  check("Vaciar la galería: 200", r.status === 200 && r.body.gallery.length === 0);
  await admin(adminPut, a.id, { body: ok });

  // ===== 4. Con Fidelización activa: el Club se muestra ======================================================
  await activateIntegration(a.id, "loyalty", { billingStartsAt: null });
  check("Club + Fidelización + interruptor: se muestra", await isClubEnabled(a.id));
  s = await pub(settingsRoute, a.slug);
  check("La carta ofrece el Club", s.body?.clubEnabled === true);
  const program = await prisma.loyaltyProgram.create({
    data: { tenantId: a.id, name: "Programa zz", type: "PURCHASES", goal: 5, rewardType: "FIXED", rewardValue: 5000 },
  });
  let c = await pub(publicGet, a.slug);
  check("Club público: 200 con marca, historia, galería y programas", c.status === 200 && c.body.title === "Club zz" && c.body.story === "Nuestra historia" && c.body.gallery.length === 2 && c.body.programs.length === 1 && c.body.storeName === "Local A" && c.body.instagramHandle === "@zzlocal", c.text.slice(0, 200));
  check("Club público: no trae datos de clientes ni de pedidos", !/customer|orders|email/i.test(Object.keys(c.body).join(",")));
  check("Otro local: su Club no se muestra (sin Fidelización)", (await pub(publicGet, b.slug)).status === 404);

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
  check("Al reactivarlo, el contenido se conserva", r.status === 200 && r.body.title === "Club zz" && r.body.gallery.length === 2);
  r = await admin(adminPut, a.id, { body: { ...ok, enabled: false } });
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
