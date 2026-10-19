import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";

// Roles y permisos, etapa 2: administración de usuarios (alta, cambio de rol, baja, contraseña) con
// la regla del último gerente. Crea locales temporales (zz-roles2-), los prueba contra un `next dev`
// ya levantado y los borra. Se corre con:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-etapa2.mts

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.cookie = `${SESSION_COOKIE}=${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers,
    redirect: "manual",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, location: res.headers.get("location") ?? "" };
}

const tenantIds: string[] = [];
try {
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const a = await prisma.tenant.create({ data: { slug: `zz-roles2-a-${stamp}`, name: "zz roles2 A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-roles2-b-${stamp}`, name: "zz roles2 B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  const mk = (tenantId: string, name: string, role: "MANAGER" | "KITCHEN") =>
    prisma.user.create({ data: { tenantId, username: `zz2-${name}-${stamp}`, passwordHash: hash, role } });
  const m1 = await mk(a.id, "g1", "MANAGER");
  const m2 = await mk(a.id, "g2", "MANAGER");
  const k1 = await mk(a.id, "cocina", "KITCHEN");
  const other = await mk(b.id, "otro", "MANAGER");
  const tok = (u: { username: string }, tenantId: string) => createSessionToken({ sub: u.username, tenantId });
  const tM1 = await tok(m1, a.id);
  const tK1 = await tok(k1, a.id);

  // ----- 1. Solo el gerente ----------------------------------------------------------------------------
  check("sin sesión: 401", (await call(null, "GET", "/api/admin/users")).status === 401);
  check("cocina no lista usuarios (403)", (await call(tK1, "GET", "/api/admin/users")).status === 403);
  check("cocina no crea usuarios (403)", (await call(tK1, "POST", "/api/admin/users", { name: "X", username: "zz2-x", password: "12345678", role: "MANAGER" })).status === 403);
  check("cocina no cambia roles (403)", (await call(tK1, "PATCH", `/api/admin/users/${k1.id}`, { role: "MANAGER" })).status === 403);
  check("cocina no abre la pantalla de usuarios", (await call(tK1, "GET", "/admin/configuracion/usuarios")).location.endsWith("/acceso-restringido"));
  check("gerente abre la pantalla de usuarios", (await call(tM1, "GET", "/admin/configuracion/usuarios")).status === 200);
  check("cocina intentando ascenderse a sí misma: la base no cambia", (await prisma.user.findUnique({ where: { id: k1.id } }))?.role === "KITCHEN");

  // ----- 2. Listado ------------------------------------------------------------------------------------
  const list = await call(tM1, "GET", "/api/admin/users");
  check("gerente lista los 3 usuarios de su local, ni uno de otro", list.status === 200 && list.json.length === 3 && !list.json.some((u: any) => u.id === other.id));
  check("el listado no trae contraseñas", !JSON.stringify(list.json).toLowerCase().includes("hash"));
  check("el listado marca quién soy", list.json.filter((u: any) => u.isSelf).map((u: any) => u.id).join() === m1.id);

  // ----- 3. Alta ---------------------------------------------------------------------------------------
  const uname = `zz2-nueva-${stamp}`;
  const created = await call(tM1, "POST", "/api/admin/users", { name: "  Nueva Cocinera ", username: ` ${uname.toUpperCase()} `, password: "clave-segura-1", role: "KITCHEN" });
  check("alta de cocina: 201", created.status === 201, JSON.stringify(created.json));
  check("el usuario se guarda en minúsculas, con su rol y local", created.json?.username === uname && created.json?.role === "KITCHEN" && created.json?.name === "Nueva Cocinera");
  const row = await prisma.user.findUnique({ where: { username: uname } });
  check("queda en el local del gerente y la contraseña está hasheada", row?.tenantId === a.id && row?.passwordHash !== "clave-segura-1" && (await bcrypt.compare("clave-segura-1", row!.passwordHash)));
  const dupe = await call(tM1, "POST", "/api/admin/users", { name: "Otra", username: uname.toUpperCase(), password: "clave-segura-1", role: "KITCHEN" });
  check("usuario repetido (aunque cambie la mayúscula): 409", dupe.status === 409);
  const dupeOther = await call(await tok(other, b.id), "POST", "/api/admin/users", { name: "Otra", username: uname, password: "clave-segura-1", role: "KITCHEN" });
  check("usuario que ya existe en OTRO local: 409", dupeOther.status === 409);
  const bad = [
    { name: "", username: "abcd", password: "12345678", role: "KITCHEN" },
    { name: "X", username: "a", password: "12345678", role: "KITCHEN" },
    { name: "X", username: "con espacios", password: "12345678", role: "KITCHEN" },
    { name: "X", username: "abcd", password: "corta", role: "KITCHEN" },
    { name: "X", username: "abcd", password: "x".repeat(73), role: "KITCHEN" },
    { name: "X", username: "abcd", password: "12345678", role: "SUPERADMIN" },
    { name: "X", username: "abcd", password: "12345678" },
  ];
  let allRejected = true;
  for (const body of bad) if ((await call(tM1, "POST", "/api/admin/users", body)).status !== 400) allRejected = false;
  check("datos inválidos: 400 en los 7 casos", allRejected);
  check("no se coló un tenantId/rol raro en el alta", (await call(tM1, "POST", "/api/admin/users", { name: "X", username: `zz2-raro-${stamp}`, password: "12345678", role: "KITCHEN", tenantId: b.id })).status === 201 &&
    (await prisma.user.findUnique({ where: { username: `zz2-raro-${stamp}` } }))?.tenantId === a.id);

  // ----- 4. Login con el usuario nuevo ------------------------------------------------------------------
  const login = await call(null, "POST", "/api/auth/login", { username: uname.toUpperCase(), password: "clave-segura-1" });
  check("la cocina nueva entra por el login de siempre (aunque escriba en mayúsculas)", login.status === 200);

  // ----- 5. Cambios de rol y estado ---------------------------------------------------------------------
  const newId = created.json.id as string;
  check("gerente ascende a la cocina nueva", (await call(tM1, "PATCH", `/api/admin/users/${newId}`, { role: "MANAGER" })).json?.role === "MANAGER");
  check("y la vuelve a cocina", (await call(tM1, "PATCH", `/api/admin/users/${newId}`, { role: "KITCHEN" })).json?.role === "KITCHEN");
  check("desactiva a la cocina nueva", (await call(tM1, "PATCH", `/api/admin/users/${newId}`, { active: false })).json?.active === false);
  check("desactivada no puede hacer login (403)", (await call(null, "POST", "/api/auth/login", { username: uname, password: "clave-segura-1" })).status === 403);
  check("la reactiva", (await call(tM1, "PATCH", `/api/admin/users/${newId}`, { active: true })).json?.active === true);
  const pw = await call(tM1, "PATCH", `/api/admin/users/${newId}`, { password: "otra-clave-2" });
  check("cambia la contraseña", pw.status === 200 && !JSON.stringify(pw.json).includes("otra-clave"));
  check("la clave vieja ya no sirve y la nueva sí", (await call(null, "POST", "/api/auth/login", { username: uname, password: "clave-segura-1" })).status === 401 && (await call(null, "POST", "/api/auth/login", { username: uname, password: "otra-clave-2" })).status === 200);
  check("PATCH vacío: 400", (await call(tM1, "PATCH", `/api/admin/users/${newId}`, {})).status === 400);
  check("PATCH con rol inválido: 400", (await call(tM1, "PATCH", `/api/admin/users/${newId}`, { role: "DIOS" })).status === 400);
  check("PATCH de un usuario inexistente: 404", (await call(tM1, "PATCH", `/api/admin/users/no-existe`, { active: false })).status === 404);
  check("gerente no toca usuarios de OTRO local (404)", (await call(tM1, "PATCH", `/api/admin/users/${other.id}`, { role: "KITCHEN" })).status === 404 && (await prisma.user.findUnique({ where: { id: other.id } }))?.role === "MANAGER");
  check("no hay DELETE de usuarios", [404, 405].includes((await call(tM1, "DELETE", `/api/admin/users/${newId}`)).status) && (await prisma.user.count({ where: { id: newId } })) === 1);

  // ----- 6. Reglas de seguridad --------------------------------------------------------------------------
  check("no podés cambiar tu propio rol (409)", (await call(tM1, "PATCH", `/api/admin/users/${m1.id}`, { role: "KITCHEN" })).status === 409);
  check("no podés desactivarte (409)", (await call(tM1, "PATCH", `/api/admin/users/${m1.id}`, { active: false })).status === 409);
  check("sí podés cambiarte el nombre", (await call(tM1, "PATCH", `/api/admin/users/${m1.id}`, { name: "Gerente Uno" })).status === 200);

  // Último gerente: m1 y m2 son gerentes. Se baja m2 (queda m1), y después m1 no puede bajar a nadie más.
  const tM2 = await tok(m2, a.id);
  check("bajar a un gerente con otro activo: OK", (await call(tM1, "PATCH", `/api/admin/users/${m2.id}`, { role: "KITCHEN" })).status === 200);
  // m1 es el único gerente: quien intente bajarlo desde otra sesión de gerente no existe; se prueba por la vía de soporte.
  const support = await createSessionToken({ sub: `blend-support:${a.slug}`, tenantId: a.id });
  const lastDemote = await call(support, "PATCH", `/api/admin/users/${m1.id}`, { role: "KITCHEN" });
  check("no se puede degradar al último gerente (409)", lastDemote.status === 409, JSON.stringify(lastDemote.json));
  const lastOff = await call(support, "PATCH", `/api/admin/users/${m1.id}`, { active: false });
  check("no se puede desactivar al último gerente (409)", lastOff.status === 409);
  check("el último gerente sigue siendo gerente y activo", (await prisma.user.findUnique({ where: { id: m1.id } }))?.role === "MANAGER" && (await prisma.user.findUnique({ where: { id: m1.id } }))?.active === true);
  // Un gerente desactivado no cuenta como "otro gerente".
  await prisma.user.update({ where: { id: m2.id }, data: { role: "MANAGER", active: false } });
  check("un gerente desactivado no cuenta como respaldo (409)", (await call(support, "PATCH", `/api/admin/users/${m1.id}`, { role: "KITCHEN" })).status === 409);
  await prisma.user.update({ where: { id: m2.id }, data: { active: true } });

  // Carrera: dos gerentes se bajan el uno al otro al mismo tiempo. Tiene que quedar uno.
  const [r1, r2] = await Promise.all([
    call(support, "PATCH", `/api/admin/users/${m1.id}`, { role: "KITCHEN" }),
    call(support, "PATCH", `/api/admin/users/${m2.id}`, { role: "KITCHEN" }),
  ]);
  const managersLeft = await prisma.user.count({ where: { tenantId: a.id, role: "MANAGER", active: true } });
  check("carrera de dos bajas simultáneas: queda al menos 1 gerente", managersLeft >= 1, `statuses ${r1.status}/${r2.status}, gerentes ${managersLeft}`);
  check("carrera: una se aplica y la otra se rechaza", [r1.status, r2.status].sort().join() === "200,409", `statuses ${r1.status}/${r2.status}`);

  // El rol nuevo rige con la sesión abierta (sin volver a entrar): m2 pasó a cocina → ya no entra a usuarios.
  void tM2;
} catch (err) {
  // Una excepción es una falla: sin esto el script terminaba en TODO OK aunque se hubiera cortado.
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-roles2-" } } });
  const leftUsers = await prisma.user.count({ where: { username: { startsWith: "zz2-" } } });
  results.push(`${left === 0 && leftUsers === 0 ? "OK  " : "FAIL"} limpieza: locales=${left} usuarios=${leftUsers} de prueba restantes`);
  if (left !== 0 || leftUsers !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
