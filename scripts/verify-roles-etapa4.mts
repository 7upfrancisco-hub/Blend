import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { argentinaDayStart, operationalDayStart } from "../src/lib/ar-time";

// Roles y permisos, etapa 4: auditoría (quién hizo qué) y jornada operativa (corte del día).
// Crea locales temporales (zz-roles4-), los prueba contra un `next dev` ya levantado y los borra:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-etapa4.mts

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();
const MIN = 60_000;

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.cookie = `${SESSION_COOKIE}=${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

const tenantIds: string[] = [];
try {
  // ----- 1. La jornada operativa (función pura, con horas fijas de Argentina) -----------------------------
  // AR = UTC-3. 2026-10-20 01:30 AR = 04:30 UTC.
  const ar = (d: string, hhmm: string) => new Date(`${d}T${hhmm}:00-03:00`);
  check("corte 0 = medianoche de Argentina (igual que antes)", operationalDayStart(0, ar("2026-10-20", "15:20")).getTime() === ar("2026-10-20", "00:00").getTime() && operationalDayStart(0, ar("2026-10-20", "15:20")).getTime() === argentinaDayStart(ar("2026-10-20", "15:20")).getTime());
  check("corte 05:00, a las 06:00: la jornada empezó hoy a las 05:00", operationalDayStart(300, ar("2026-10-20", "06:00")).getTime() === ar("2026-10-20", "05:00").getTime());
  check("corte 05:00, a las 01:30: seguimos en la jornada de AYER (turno que cruza medianoche)", operationalDayStart(300, ar("2026-10-20", "01:30")).getTime() === ar("2026-10-19", "05:00").getTime());
  check("corte 05:00, justo a las 05:00: empieza la jornada nueva", operationalDayStart(300, ar("2026-10-20", "05:00")).getTime() === ar("2026-10-20", "05:00").getTime());
  check("corte 05:00, a las 04:59: todavía la de ayer", operationalDayStart(300, ar("2026-10-20", "04:59")).getTime() === ar("2026-10-19", "05:00").getTime());
  check("corte 05:00 al cruzar de mes (1° a las 02:00 → 30 del mes anterior)", operationalDayStart(300, ar("2026-11-01", "02:00")).getTime() === ar("2026-10-31", "05:00").getTime());
  const night = operationalDayStart(300, ar("2026-10-20", "01:30")).getTime();
  const inJornada = (hhmm: string, d: string) => ar(d, hhmm).getTime() >= night;
  check("un pedido de las 23:50 de ayer y uno de la 01:00 de hoy conservan la misma jornada; el de las 04:00 de ayer no", inJornada("23:50", "2026-10-19") && inJornada("01:00", "2026-10-20") && !inJornada("04:00", "2026-10-19"));

  // ----- 2. Datos -----------------------------------------------------------------------------------------
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const a = await prisma.tenant.create({ data: { slug: `zz-roles4-a-${stamp}`, name: "zz roles4 A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-roles4-b-${stamp}`, name: "zz roles4 B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  const mk = (tenantId: string, name: string, role: "MANAGER" | "KITCHEN") => prisma.user.create({ data: { tenantId, username: `zz4-${name}-${stamp}`, name: `Nombre ${name}`, passwordHash: hash, role } });
  const manager = await mk(a.id, "g", "MANAGER");
  const kitchen = await mk(a.id, "c", "KITCHEN");
  const otherManager = await mk(b.id, "otro", "MANAGER");
  const tok = (u: { username: string }, tenantId: string) => createSessionToken({ sub: u.username, tenantId });
  const tM = await tok(manager, a.id);
  const tK = await tok(kitchen, a.id);
  const tB = await tok(otherManager, b.id);
  const tS = await createSessionToken({ sub: `blend-support:${a.slug}`, tenantId: a.id });

  const cat = await prisma.category.create({ data: { tenantId: a.id, name: "Helados" } });
  const prod = await prisma.product.create({ data: { tenantId: a.id, categoryId: cat.id, name: "Cucurucho", price: 1000 } });
  const driver = await prisma.driver.create({ data: { tenantId: a.id, name: "Pedro Repartidor", phone: "5493462000000" } });
  const period = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
    async function order(status: string, opts: { minutesAgo?: number; type?: "PICKUP" | "DELIVERY"; qty?: number } = {}) {
    const total = 1000 * (opts.qty ?? 2);
    // El siguiente número libre (la aplicación también asigna números al cargar pedidos a mano).
    const max = await prisma.order.aggregate({ where: { tenantId: a.id, numberPeriod: period }, _max: { number: true } });
    const num = (max._max.number ?? 5000) + 1;
    return prisma.order.create({
      data: {
        tenantId: a.id, number: num, numberPeriod: period, orderType: opts.type ?? "PICKUP", deliveryAddress: opts.type === "DELIVERY" ? "Belgrano 1" : null,
        customerFirstName: "Cli", customerLastName: "Zz", customerPhone: "5491100000000", total, status: status as any,
        createdAt: new Date(Date.now() - (opts.minutesAgo ?? 0) * MIN),
        items: { create: [{ productId: prod.id, productName: "Cucurucho", price: 1000, quantity: opts.qty ?? 2 }] },
        payment: { create: { provider: "CASH", status: "PENDING", amount: total } },
      },
      include: { items: true },
    });
  }
  const audit = (extra: Record<string, unknown> = {}) => prisma.auditLog.findMany({ where: { tenantId: a.id, ...extra }, orderBy: { createdAt: "asc" } });

  // ----- 3. Pedidos: cada acción deja su registro -------------------------------------------------------
  const o1 = await order("PENDING");
  check("cocina confirma el pedido", (await call(tK, "PATCH", `/api/admin/orders/${o1.id}`, { status: "CONFIRMED" })).status === 200);
  let rows = await audit({ entityType: "ORDER", entityId: o1.id });
  check("queda ORDER_STATUS con quién, rol, antes y después", rows.length === 1 && rows[0].action === "ORDER_STATUS" && rows[0].actorUsername === kitchen.username && rows[0].actorRole === "KITCHEN" && (rows[0].before as any).status === "PENDING" && (rows[0].after as any).status === "CONFIRMED" && rows[0].entityLabel === `Pedido #${o1.number}`, JSON.stringify(rows[0]));
  await call(tK, "PATCH", `/api/admin/orders/${o1.id}`, { status: "CONFIRMED" });
  check("repetir el mismo estado (no-op) NO registra nada", (await audit({ entityId: o1.id })).length === 1);
  const bad = await call(tK, "PATCH", `/api/admin/orders/${o1.id}`, { status: "PENDING" });
  check("una transición inválida (409) NO registra nada", bad.status === 409 && (await audit({ entityId: o1.id })).length === 1);

  check("cocina registra el cobro", (await call(tK, "PATCH", `/api/admin/orders/${o1.id}`, { markPaid: true })).status === 200);
  await call(tK, "PATCH", `/api/admin/orders/${o1.id}`, { markPaid: true });
  rows = await audit({ entityId: o1.id, action: "ORDER_PAID" });
  check("el cobro queda UNA sola vez, con monto y medio, aunque se repita", rows.length === 1 && rows[0].actorUsername === kitchen.username && (rows[0].after as any).amount === 2000 && (rows[0].after as any).provider === "CASH", JSON.stringify(rows.map((r) => r.after)));

  // Cinco pedidos de cobro simultáneos del mismo pedido: se cobra una vez y queda UN solo registro.
  const racePay = await order("CONFIRMED");
  const payBurst = await Promise.all(Array.from({ length: 5 }, () => call(tK, "PATCH", `/api/admin/orders/${racePay.id}`, { markPaid: true })));
  check("5 cobros simultáneos del mismo pedido: todos OK, un solo registro de auditoría", payBurst.every((r) => r.status === 200) && (await audit({ entityId: racePay.id, action: "ORDER_PAID" })).length === 1, `${(await audit({ entityId: racePay.id, action: "ORDER_PAID" })).length} registros`);

  const d = await order("CONFIRMED", { type: "DELIVERY" });
  await call(tK, "PATCH", `/api/admin/orders/${d.id}`, { driverId: driver.id });
  await call(tK, "PATCH", `/api/admin/orders/${d.id}`, { driverId: driver.id });
  await call(tK, "PATCH", `/api/admin/orders/${d.id}`, { extraDelayMinutes: 15 });
  rows = await audit({ entityId: d.id });
  const drv = rows.filter((r) => r.action === "ORDER_DRIVER");
  check("asignar repartidor: queda con el nombre (y no se duplica)", drv.length === 1 && (drv[0].after as any).driver === "Pedro Repartidor" && (drv[0].before as any).driver === null, JSON.stringify(drv.map((r) => r.after)));
  const dly = rows.filter((r) => r.action === "ORDER_DELAY");
  check("cambiar la demora: queda con valor anterior y nuevo", dly.length === 1 && (dly[0].before as any).extraDelayMinutes === 0 && (dly[0].after as any).extraDelayMinutes === 15);

  const c = await order("PENDING");
  const canc = await call(tM, "PATCH", `/api/admin/orders/${c.id}`, { status: "CANCELLED", cancelReason: "Cliente no responde" });
  rows = await audit({ entityId: c.id });
  check("cancelar: queda ORDER_CANCELLED con el motivo y quién (gerente)", canc.status === 200 && rows.length === 1 && rows[0].action === "ORDER_CANCELLED" && rows[0].reason === "Cliente no responde" && rows[0].actorRole === "MANAGER" && rows[0].actorUsername === manager.username);
  const noReason = await call(tM, "PATCH", `/api/admin/orders/${(await order("PENDING")).id}`, { status: "CANCELLED" });
  check("cancelar sin motivo se rechaza y no registra", noReason.status === 400);

  const e = await order("CONFIRMED", { qty: 2 });
  const edit = await call(tK, "POST", `/api/admin/orders/${e.id}/items`, { lines: [{ keepItemId: e.items[0].id, quantity: 5 }] });
  rows = await audit({ entityId: e.id });
  check("editar productos: queda ORDER_ITEMS con total anterior y nuevo", edit.status === 200 && rows.length === 1 && rows[0].action === "ORDER_ITEMS" && (rows[0].before as any).total === 2000 && (rows[0].after as any).total === 5000 && String((rows[0].after as any).items).includes("5× Cucurucho"), JSON.stringify(rows[0]?.after));

  const created = await call(tK, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Mostrador", paymentMethod: "CASH", items: [{ productId: prod.id, quantity: 1 }] });
  rows = created.status === 201 ? await audit({ action: "ORDER_CREATED", entityId: created.json.id }) : [];
  check("cargar un pedido a mano: queda ORDER_CREATED con quién lo cargó", created.status === 201 && rows.length === 1 && rows[0].actorUsername === kitchen.username, `status ${created.status} ${created.text.slice(0, 120)}`);

  const sup = await order("PENDING");
  await call(tS, "PATCH", `/api/admin/orders/${sup.id}`, { status: "CONFIRMED" });
  rows = await audit({ entityId: sup.id });
  check("el soporte de Blend queda registrado como tal", rows.length === 1 && rows[0].actorUsername === `blend-support:${a.slug}` && rows[0].actorRole === "MANAGER");

  // ----- 4. Usuarios y configuración -----------------------------------------------------------------------
  const nu = await call(tM, "POST", "/api/admin/users", { name: "Nueva Persona", username: `zz4-nueva-${stamp}`, password: "clave-secreta-99", role: "KITCHEN" });
  const nid = nu.json.id as string;
  await call(tM, "PATCH", `/api/admin/users/${nid}`, { role: "MANAGER" });
  await call(tM, "PATCH", `/api/admin/users/${nid}`, { name: "Nombre Cambiado" });
  await call(tM, "PATCH", `/api/admin/users/${nid}`, { active: false });
  await call(tM, "PATCH", `/api/admin/users/${nid}`, { password: "otra-clave-secreta-1" });
  await call(tM, "PATCH", `/api/admin/users/${nid}`, { role: "MANAGER" }); // sin cambio real
  rows = await audit({ entityType: "USER", entityId: nid });
  const acts = rows.map((r) => r.action).join(",");
  check("usuarios: alta, rol, nombre, baja y contraseña quedan registrados (el no-op no)", acts === "USER_CREATED,USER_ROLE,USER_NAME,USER_ACTIVE,USER_PASSWORD", acts);
  check("el cambio de rol guarda antes y después", (rows[1].before as any).role === "KITCHEN" && (rows[1].after as any).role === "MANAGER");
  check("NUNCA se guarda ninguna contraseña ni hash en el registro", !JSON.stringify(await audit()).match(/clave-secreta|otra-clave|\$2[aby]\$/));
  const denied = await call(tM, "PATCH", `/api/admin/users/${manager.id}`, { role: "KITCHEN" });
  check("un cambio rechazado (409) no registra", denied.status === 409 && (await audit({ entityId: manager.id })).length === 0);

  await call(tK, "PATCH", "/api/admin/settings", { storeOpen: false });
  await call(tK, "PATCH", "/api/admin/settings", { storeOpen: false });
  await call(tM, "PATCH", "/api/admin/settings", { deliveryFee: 750 });
  rows = await audit({ entityType: "SETTINGS" });
  check("configuración: cierre del local (cocina) y costo de envío (gerente) registrados, sin duplicar el repetido", rows.length === 2 && rows[0].actorRole === "KITCHEN" && (rows[0].before as any).storeOpen === true && (rows[0].after as any).storeOpen === false && rows[1].actorRole === "MANAGER" && (rows[1].after as any).deliveryFee === 750, JSON.stringify(rows.map((r) => r.after)));
  await call(tK, "PATCH", "/api/admin/settings", { deliveryFee: 1 });
  check("un cambio de configuración prohibido a cocina no registra nada", (await audit({ entityType: "SETTINGS" })).length === 2);

  // ----- 5. Consulta: solo gerente, filtros, paginado, aislamiento --------------------------------------
  check("la cocina no puede consultar la auditoría (403)", (await call(tK, "GET", "/api/admin/audit")).status === 403);
  check("sin sesión: 401", (await call(null, "GET", "/api/admin/audit")).status === 401);
  check("la cocina no abre la pantalla de auditoría", (await fetch(BASE + "/admin/auditoria", { headers: { cookie: `${SESSION_COOKIE}=${tK}` }, redirect: "manual" })).headers.get("location")?.endsWith("/acceso-restringido") === true);
  const total = await prisma.auditLog.count({ where: { tenantId: a.id } });
  const all = await call(tM, "GET", "/api/admin/audit?limit=200");
  check("el gerente ve todos los registros, el más nuevo primero", all.status === 200 && all.json.entries.length === total && all.json.entries[0].createdAt >= all.json.entries[total - 1].createdAt, `${all.json?.entries?.length}/${total}`);
  check("cada registro trae el nombre de la persona", all.json.entries.some((x: any) => x.actorName === "Nombre c") && all.json.entries.some((x: any) => x.actorName === "Nombre g"));
  const fType = await call(tM, "GET", "/api/admin/audit?type=USER&limit=200");
  check("filtro por tipo", fType.json.entries.length === 5 && fType.json.entries.every((x: any) => x.entityType === "USER"));
  const fUser = await call(tM, "GET", `/api/admin/audit?user=${kitchen.username}&limit=200`);
  check("filtro por persona", fUser.json.entries.length > 0 && fUser.json.entries.every((x: any) => x.actorUsername === kitchen.username));
  const fQ = await call(tM, "GET", `/api/admin/audit?q=${encodeURIComponent("#" + o1.number)}&limit=200`);
  check("filtro por número de pedido", fQ.json.entries.length === 2 && fQ.json.entries.every((x: any) => x.entityLabel === `Pedido #${o1.number}`), `${fQ.json.entries.length}`);
  const today = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() - 3 * 3600_000 + 24 * 3600_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 3 * 3600_000 - 24 * 3600_000).toISOString().slice(0, 10);
  check("filtro por fecha: hoy incluye todo; solo ayer no trae nada; solo mañana no trae nada", (await call(tM, "GET", `/api/admin/audit?from=${today}&to=${today}&limit=200`)).json.entries.length === total && (await call(tM, "GET", `/api/admin/audit?from=${yesterday}&to=${yesterday}`)).json.entries.length === 0 && (await call(tM, "GET", `/api/admin/audit?from=${tomorrow}`)).json.entries.length === 0);
  const seen = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;
  do {
    const p: any = await call(tM, "GET", `/api/admin/audit?limit=4${cursor ? `&cursor=${cursor}` : ""}`);
    for (const x of p.json.entries) seen.add(x.id);
    cursor = p.json.nextCursor;
    pages++;
  } while (cursor && pages < 50);
  check("paginado de a 4: recorre TODO sin repetir ni saltear", seen.size === total && pages === Math.ceil(total / 4), `${seen.size}/${total} en ${pages} páginas`);
  const other = await call(tB, "GET", "/api/admin/audit?limit=200");
  check("otro local no ve nada de este (aislamiento)", other.status === 200 && other.json.entries.length === 0);
  const before = await prisma.auditLog.count({ where: { tenantId: a.id } });
  const w = await Promise.all([call(tM, "POST", "/api/admin/audit", {}), call(tM, "PATCH", "/api/admin/audit", {}), call(tM, "DELETE", "/api/admin/audit"), call(tM, "DELETE", `/api/admin/audit/${all.json.entries[0].id}`)]);
  check("no existe forma de escribir, modificar ni borrar el registro desde la aplicación", w.every((r) => r.status === 405 || r.status === 404) && (await prisma.auditLog.count({ where: { tenantId: a.id } })) === before, w.map((r) => r.status).join(","));

  // ----- 6. Jornada configurable --------------------------------------------------------------------------
  check("cocina no puede cambiar el inicio de la jornada (403)", (await call(tK, "PATCH", "/api/admin/settings", { dayCutoffMinutes: 300 })).status === 403);
  for (const bad of [-1, 721, 1.5, "300"]) check(`valor inválido ${JSON.stringify(bad)} → 400`, (await call(tM, "PATCH", "/api/admin/settings", { dayCutoffMinutes: bad })).status === 400);
  const ok = await call(tM, "PATCH", "/api/admin/settings", { dayCutoffMinutes: 300 });
  check("el gerente lo cambia y queda auditado", ok.status === 200 && ok.json.dayCutoffMinutes === 300 && (await audit({ entityType: "SETTINGS" })).some((r) => (r.after as any).dayCutoffMinutes === 300));
  await call(tM, "PATCH", "/api/admin/settings", { dayCutoffMinutes: 0 });

  // Corte puesto 60 min atrás: un pedido de hace 30 min es de ESTA jornada; uno de hace 90 min, de la anterior.
  const nowAr = new Date(Date.now() - 3 * 3600_000);
  const minutesIntoDay = nowAr.getUTCHours() * 60 + nowAr.getUTCMinutes();
  const cutoff = (minutesIntoDay - 60 + 1440) % 1440;
  await prisma.settings.update({ where: { tenantId: a.id }, data: { dayCutoffMinutes: cutoff } });
  await prisma.order.deleteMany({ where: { tenantId: a.id } });
  const inside = await order("DELIVERED", { minutesAgo: 30, qty: 3 });
  const outside = await order("DELIVERED", { minutesAgo: 90, qty: 7 });
  const live = await order("PENDING", { minutesAgo: 5 });
  const fin = await call(tK, "GET", "/api/orders?status=DELIVERED,CANCELLED");
  check("finalizados de la jornada: incluye el de hace 30 min y NO el de hace 90 min", fin.json.some((o: any) => o.id === inside.id) && !fin.json.some((o: any) => o.id === outside.id), `${fin.json.length} pedidos`);
  check("el gerente sigue viendo ambos", (await call(tM, "GET", "/api/orders?status=DELIVERED,CANCELLED")).json.length === 2);
  const met = await call(tK, "GET", "/api/admin/metrics");
  check("pedidos del día: cuenta solo los de la jornada actual", met.json.orders === 2 && met.json.byStatus.DELIVERED === 1, JSON.stringify(met.json));
  const kitchenSummary = await call(tK, "GET", "/api/admin/kitchen-summary");
  void live;
  check("más vendido de hoy: respeta la jornada (no suma las 7 unidades de la anterior)", (kitchenSummary.json.topToday ?? []).every((r: any) => r.units !== 10 && r.units !== 7) && (kitchenSummary.json.topToday ?? []).some((r: any) => r.units === 3), JSON.stringify(kitchenSummary.json.topToday));
  const mM = await call(tM, "GET", "/api/admin/metrics");
  check("el gerente ve el facturado de la jornada actual (entregado 3000 + pendiente 2000), sin los 7000 de la anterior", mM.json.revenue === 5000, JSON.stringify(mM.json));
  await prisma.settings.update({ where: { tenantId: a.id }, data: { dayCutoffMinutes: 0 } });
} catch (err) {
  // Una excepción es una falla: sin esto el script terminaba en TODO OK aunque se hubiera cortado.
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-roles4-" } } });
  const leftU = await prisma.user.count({ where: { username: { startsWith: "zz4-" } } });
  const leftL = await prisma.auditLog.count({ where: { actorUsername: { startsWith: "zz4-" } } });
  results.push(`${left === 0 && leftU === 0 && leftL === 0 ? "OK  " : "FAIL"} limpieza: locales=${left} usuarios=${leftU} registros=${leftL} de prueba restantes`);
  if (left !== 0 || leftU !== 0 || leftL !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
