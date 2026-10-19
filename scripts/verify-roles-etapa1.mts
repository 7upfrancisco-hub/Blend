import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { canAccess } from "../src/lib/permissions";

// Roles y permisos, etapa 1: gerente y cocina, con control de acceso en el servidor. Crea locales
// temporales (zz-roles-), los prueba contra un `next dev` ya levantado y los borra. Se corre con:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-etapa1.mts
// Tarda ~40 s porque espera a que venza la caché de 30 s del middleware.

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

const stamp = Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(
  token: string | null,
  method: string,
  path: string,
  extraHeaders: Record<string, string> = {},
  body?: unknown
) {
  const headers: Record<string, string> = { ...extraHeaders };
  if (token) headers.cookie = `${SESSION_COOKIE}=${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers,
    redirect: "manual",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  await res.arrayBuffer().catch(() => null);
  return { status: res.status, location: res.headers.get("location") ?? "" };
}

const tenantIds: string[] = [];
try {
  // ----- 1. Reglas puras --------------------------------------------------------------------------------
  check("gerente accede a todo", canAccess("MANAGER", "DELETE", "/api/admin/products/x") && canAccess("MANAGER", "GET", "/admin/metricas"));
  check("rol desconocido no accede a nada", !canAccess(null, "GET", "/comanda") && !canAccess(null, "GET", "/api/orders"));
  check("cocina entra a la comanda", canAccess("KITCHEN", "GET", "/comanda") && canAccess("KITCHEN", "GET", "/api/orders"));
  check("cocina no entra a métricas ni clientes", !canAccess("KITCHEN", "GET", "/api/admin/metrics/history") && !canAccess("KITCHEN", "GET", "/api/admin/customers") && !canAccess("KITCHEN", "GET", "/admin/stock"));
  check("cocina: método no listado = denegado", !canAccess("KITCHEN", "DELETE", "/api/admin/orders/abc") && !canAccess("KITCHEN", "PATCH", "/api/admin/products"));
  check("cocina: ruta nueva no listada = denegada", !canAccess("KITCHEN", "GET", "/api/admin/lo-que-venga") && !canAccess("KITCHEN", "GET", "/admin/lo-que-venga"));
  check("cocina: una ruta que solo empieza igual no cuela", !canAccess("KITCHEN", "GET", "/comandaX") && !canAccess("KITCHEN", "POST", "/api/admin/orders/abc/items/extra"));

  // ----- 2. Datos de prueba -----------------------------------------------------------------------------
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const a = await prisma.tenant.create({ data: { slug: `zz-roles-a-${stamp}`, name: "zz roles A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-roles-b-${stamp}`, name: "zz roles B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  const mk = (tenantId: string, name: string, role: "MANAGER" | "KITCHEN", active = true) =>
    prisma.user.create({ data: { tenantId, username: `zz-${name}-${stamp}`, passwordHash: hash, role, active } });
  const manager = await mk(a.id, "gerente", "MANAGER");
  const kitchen = await mk(a.id, "cocina", "KITCHEN");
  const toPromote = await mk(a.id, "ascender", "KITCHEN");
  const toDeactivate = await mk(a.id, "baja", "MANAGER");
  const toDelete = await mk(a.id, "borrar", "MANAGER");
  const inactive = await mk(a.id, "inactivo", "KITCHEN", false);
  const otherTenantUser = await mk(b.id, "otrolocal", "MANAGER");
  const tok = (u: { username: string }, tenantId: string) => createSessionToken({ sub: u.username, tenantId });

  const tManager = await tok(manager, a.id);
  const tKitchen = await tok(kitchen, a.id);

  // ----- 3. Sin sesión ----------------------------------------------------------------------------------
  check("sin sesión: API 401", (await call(null, "GET", "/api/admin/metrics")).status === 401);
  const noSessionPage = await call(null, "GET", "/comanda");
  check("sin sesión: pantalla → /login", noSessionPage.status === 307 && noSessionPage.location.includes("/login"));

  // ----- 4. Gerente: todo igual que antes ---------------------------------------------------------------
  for (const p of ["/api/admin/metrics", "/api/admin/settings", "/api/admin/customers", "/api/admin/menu", "/api/orders"]) {
    const r = await call(tManager, "GET", p);
    check(`gerente: GET ${p}`, r.status === 200, `status ${r.status}`);
  }
  for (const p of ["/admin", "/admin/metricas", "/admin/clientes", "/comanda", "/inicio"]) {
    const r = await call(tManager, "GET", p);
    check(`gerente: pantalla ${p}`, r.status === 200, `status ${r.status}`);
  }

  // ----- 5. Cocina: solo lo operativo -------------------------------------------------------------------
  const kitchenDenied = [
    "/api/admin/metrics/history", "/api/admin/metrics/export", "/api/admin/customers",
    "/api/admin/reports/ventas", "/api/admin/products", "/api/admin/stock", "/api/admin/coupons",
    "/api/admin/discounts", "/api/admin/billing", "/api/admin/marketing/campaigns", "/api/admin/integrations",
    "/api/admin/support", "/api/admin/inbox", "/api/admin/intelligence",
  ];
  for (const p of kitchenDenied) {
    const r = await call(tKitchen, "GET", p);
    check(`cocina: GET ${p} → 403`, r.status === 403, `status ${r.status}`);
  }
  const kPatch = await call(tKitchen, "PATCH", "/api/admin/settings", {}, { deliveryFee: 1 });
  check("cocina: no puede modificar la configuración", kPatch.status === 403, `status ${kPatch.status}`);
  const kDel = await call(tKitchen, "DELETE", "/api/admin/orders/abc");
  check("cocina: DELETE de pedidos → 403", kDel.status === 403, `status ${kDel.status}`);
  for (const p of ["/api/admin/settings", "/api/admin/menu", "/api/admin/drivers", "/api/orders"]) {
    const r = await call(tKitchen, "GET", p);
    check(`cocina: GET ${p} (lo que usa la comanda)`, r.status === 200, `status ${r.status}`);
  }
  const kStatus = await call(tKitchen, "PATCH", "/api/admin/orders/no-existe", {}, { status: "CONFIRMED" });
  check("cocina: llega a la ruta de estado de pedido (404, no 403)", kStatus.status === 404 || kStatus.status === 400, `status ${kStatus.status}`);
  const kCreate = await call(tKitchen, "POST", "/api/admin/orders", {}, {});
  check("cocina: llega a la ruta de crear pedido (400, no 403)", kCreate.status === 400, `status ${kCreate.status}`);
  const kComanda = await call(tKitchen, "GET", "/comanda");
  check("cocina: abre /comanda", kComanda.status === 200, `status ${kComanda.status}`);
  const kInicio = await call(tKitchen, "GET", "/inicio");
  check("cocina: abre /inicio (elige comanda o panel de cocina)", kInicio.status === 200, `${kInicio.status} ${kInicio.location}`);
  for (const p of ["/admin/metricas", "/admin/stock", "/admin/marketing", "/admin/configuracion"]) {
    const r = await call(tKitchen, "GET", p);
    check(`cocina: pantalla ${p} → Acceso restringido`, r.status === 307 && r.location.endsWith("/acceso-restringido"), `${r.status} ${r.location}`);
  }
  const restricted = await call(null, "GET", "/acceso-restringido");
  check("la pantalla Acceso restringido abre", restricted.status === 200, `status ${restricted.status}`);

  // ----- 6. No se puede falsear el rol ni el local ------------------------------------------------------
  const spoof = await call(tKitchen, "GET", "/api/admin/metrics/history", {
    "x-user-role": "MANAGER", "x-tenant-id": b.id, "x-user-name": "otro",
  });
  check("cocina: headers falsos de rol/local no sirven", spoof.status === 403, `status ${spoof.status}`);
  const forged = await call(await tok(otherTenantUser, a.id), "GET", "/api/orders");
  check("usuario de otro local con la sesión de este: 401", forged.status === 401, `status ${forged.status}`);

  // ----- 7. Cuenta desactivada y soporte ----------------------------------------------------------------
  const inactiveApi = await call(await tok(inactive, a.id), "GET", "/api/orders");
  check("usuario inactivo: su sesión no sirve (401)", inactiveApi.status === 401, `status ${inactiveApi.status}`);
  const inactivePage = await call(await tok(inactive, a.id), "GET", "/comanda");
  check("usuario inactivo: pantalla → /login", inactivePage.status === 307 && inactivePage.location.includes("/login"), `${inactivePage.status} ${inactivePage.location}`);
  const support = await createSessionToken({ sub: `blend-support:${a.slug}`, tenantId: a.id });
  const sup = await call(support, "GET", "/api/admin/metrics/history");
  check("soporte de Blend entra como gerente", sup.status === 200, `status ${sup.status}`);

  // ----- 8. Login ----------------------------------------------------------------------------------------
  const login = (u: string, p: string) => call(null, "POST", "/api/auth/login", {}, { username: u, password: p });
  check("login: cocina entra", (await login(kitchen.username, "zz-pass-1234")).status === 200);
  check("login: usuario inactivo no entra (403)", (await login(inactive.username, "zz-pass-1234")).status === 403);
  check("login: contraseña mala (401)", (await login(kitchen.username, "mala")).status === 401);

  // ----- 9. Cambios con la sesión abierta (caché de 30 s del middleware) --------------------------------
  // Se llenan las cachés con el estado viejo y se cambia la base.
  await call(await tok(toPromote, a.id), "GET", "/api/admin/metrics/history"); // cocina → 403
  await call(await tok(toDeactivate, a.id), "GET", "/api/orders");     // gerente → 200
  await call(await tok(toDelete, a.id), "GET", "/api/orders");         // gerente → 200
  check("antes: el que será ascendido es cocina (403)", (await call(await tok(toPromote, a.id), "GET", "/api/admin/metrics/history")).status === 403);
  await prisma.user.update({ where: { id: toPromote.id }, data: { role: "MANAGER" } });
  await prisma.user.update({ where: { id: toDeactivate.id }, data: { active: false } });
  await prisma.user.delete({ where: { id: toDelete.id } });
  console.log("Esperando 32 s a que venza la caché del middleware…");
  await sleep(32_000);
  check("cambio de rol con la sesión abierta: ahora ve métricas", (await call(await tok(toPromote, a.id), "GET", "/api/admin/metrics/history")).status === 200);
  check("desactivar corta la sesión abierta (401)", (await call(await tok(toDeactivate, a.id), "GET", "/api/orders")).status === 401);
  check("borrar el usuario corta la sesión abierta (401)", (await call(await tok(toDelete, a.id), "GET", "/api/orders")).status === 401);
  await prisma.user.update({ where: { id: toPromote.id }, data: { role: "KITCHEN" } });

  // ----- 10. Datos existentes: nadie quedó sin acceso ---------------------------------------------------
  const real = await prisma.user.findMany({ where: { tenant: { slug: { not: { startsWith: "zz-" } } } }, select: { username: true, role: true, active: true } });
  check("usuarios existentes: todos gerente y activos", real.length > 0 && real.every((u) => u.role === "MANAGER" && u.active), `${real.length} usuarios`);
} catch (err) {
  // Una excepción es una falla: sin esto el script terminaba en TODO OK aunque se hubiera cortado.
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-roles-" } } });
  results.push(`${left === 0 ? "OK  " : "FAIL"} limpieza: locales de prueba restantes = ${left}`);
  if (left !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
