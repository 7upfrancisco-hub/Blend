import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { argentinaMonthStart } from "../src/lib/ar-time";

// Roles y permisos, etapa 3: la cocina trabaja la comanda sin ver números del negocio, y tiene su
// dashboard de productos. Crea un local temporal (zz-roles3-) con pedidos de hoy, de otro día y de
// otro mes, lo prueba contra un `next dev` ya levantado y lo borra. Se corre con:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-etapa3.mts

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();
const DAY = 24 * 60 * 60 * 1000;

async function call(token: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extra };
  if (token) headers.cookie = `${SESSION_COOKIE}=${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, location: res.headers.get("location") ?? "" };
}

let tenantId: string | null = null;
try {
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const t = await prisma.tenant.create({ data: { slug: `zz-roles3-${stamp}`, name: "zz roles3", settings: { create: { storeName: "Heladería Demo" } } } });
  tenantId = t.id;
  const manager = await prisma.user.create({ data: { tenantId, username: `zz3-g-${stamp}`, name: "Lucía Gerente", passwordHash: hash, role: "MANAGER" } });
  const kitchen = await prisma.user.create({ data: { tenantId, username: `zz3-c-${stamp}`, name: "Juan Cocina", passwordHash: hash, role: "KITCHEN" } });
  const tM = await createSessionToken({ sub: manager.username, tenantId });
  const tK = await createSessionToken({ sub: kitchen.username, tenantId });
  const tS = await createSessionToken({ sub: `blend-support:${t.slug}`, tenantId });

  // ----- Datos: categoría, productos, pedidos -----------------------------------------------------------
  const cat = await prisma.category.create({ data: { tenantId, name: "Helados" } });
  const mkProd = (name: string, price: number, extra: object = {}) => prisma.product.create({ data: { tenantId, categoryId: cat.id, name, price, ...extra } });
  const pA = await mkProd("Cucurucho", 1000);
  const pB = await mkProd("Cuarto kilo", 5000);
  await mkProd("Torta helada", 9000, { available: false });
  await mkProd("Sundae", 3000, { availableDelivery: false });

  const period = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 7);
  let n = 0;
  async function order(status: string, items: [string, number, number][], opts: { ageDays?: number; payment?: "CASH" | null } = {}) {
    const createdAt = new Date(Date.now() - (opts.ageDays ?? 0) * DAY);
    return prisma.order.create({
      data: {
        tenantId, number: ++n, numberPeriod: opts.ageDays && opts.ageDays > 31 ? "2020-01" : period,
        orderType: "PICKUP", customerFirstName: "Cli", customerLastName: "Zz", customerPhone: "5491100000000",
        total: items.reduce((s, i) => s + i[1] * i[2], 0), status: status as any, createdAt,
        items: { create: items.map(([productName, price, quantity]) => ({ productName, price, quantity })) },
        ...(opts.payment ? { payment: { create: { provider: "CASH", status: "PENDING", amount: items.reduce((s, i) => s + i[1] * i[2], 0) } } } : {}),
      },
    });
  }
  // Hoy: 3 cucuruchos entregados, 2 cuartos en preparación (aceptados), 5 cucuruchos pendientes (NO cuentan), 4 cuartos cancelados (NO cuentan).
  await order("DELIVERED", [["Cucurucho", 1000, 3]]);
  const prep = await order("IN_PROGRESS", [["Cuarto kilo", 5000, 2]]);
  await order("PENDING", [["Cucurucho", 1000, 5]], { payment: "CASH" });
  await order("CANCELLED", [["Cuarto kilo", 5000, 4]]);
  // Otro día del mismo mes si hubiera (si hoy es día 1, queda fuera del mes igual), y uno de hace 40 días (otro mes).
  const monthStart = argentinaMonthStart();
  const sameMonthEarlier = Date.now() - DAY > monthStart.getTime() + 60_000;
  if (sameMonthEarlier) await order("DELIVERED", [["Cucurucho", 1000, 10]], { ageDays: 1 });
  const old = await order("DELIVERED", [["Cucurucho", 1000, 100]], { ageDays: 40 });
  const expectedMonthCucurucho = 3 + (sameMonthEarlier ? 10 : 0);

  // ----- 1. Métricas: la cocina no recibe plata ---------------------------------------------------------
  const mM = await call(tM, "GET", "/api/admin/metrics");
  check("gerente: métricas con facturación y a cobrar", mM.status === 200 && typeof mM.json.revenue === "number" && typeof mM.json.cashPending === "number", JSON.stringify(mM.json));
  const mK = await call(tK, "GET", "/api/admin/metrics");
  check("cocina: métricas 200", mK.status === 200);
  check("cocina: la respuesta NO trae revenue ni cashPending", !("revenue" in mK.json) && !("cashPending" in mK.json), Object.keys(mK.json ?? {}).join(","));
  check("cocina: el texto de la respuesta no contiene los importes", !mK.text.includes("revenue") && !mK.text.includes("cashPending"));
  check("cocina: sí recibe cantidades (pedidos y por estado)", mK.json.orders === 3 && mK.json.byStatus.PENDING === 1 && mK.json.byStatus.IN_PROGRESS === 1 && mK.json.byStatus.DELIVERED === 1, JSON.stringify(mK.json));
  check("cocina: no puede pedir métricas con historial, reportes ni exportación", (await Promise.all(["/api/admin/metrics/history", "/api/admin/metrics/products", "/api/admin/metrics/export", "/api/admin/reports/ventas"].map((p) => call(tK, "GET", p)))).every((r) => r.status === 403));

  // ----- 2. Resumen de cocina ---------------------------------------------------------------------------
  const sK = await call(tK, "GET", "/api/admin/kitchen-summary");
  check("cocina: resumen 200", sK.status === 200);
  const topMonth = Object.fromEntries((sK.json?.topMonth ?? []).map((r: any) => [r.name, r.units]));
  const topToday = Object.fromEntries((sK.json?.topToday ?? []).map((r: any) => [r.name, r.units]));
  check("más vendido del mes: cuenta solo pedidos aceptados (sin pendientes ni cancelados ni otro mes)", topMonth["Cucurucho"] === expectedMonthCucurucho && topMonth["Cuarto kilo"] === 2, JSON.stringify(topMonth));
  check("más vendido de hoy: solo lo de hoy", topToday["Cucurucho"] === 3 && topToday["Cuarto kilo"] === 2, JSON.stringify(topToday));
  check("ordenado de mayor a menor", sK.json.topMonth[0].units >= sK.json.topMonth[sK.json.topMonth.length - 1].units);
  const pausedNames = Object.fromEntries((sK.json?.paused ?? []).map((p: any) => [p.name, p.status]));
  check("pausados: agotado y sin delivery; los disponibles no aparecen", pausedNames["Torta helada"] === "unavailable" && pausedNames["Sundae"] === "noDelivery" && !("Cucurucho" in pausedNames), JSON.stringify(pausedNames));
  check("el resumen no trae NINGÚN importe (ni precio, ni total, ni revenue)", !/price|total|revenue|amount|\$/i.test(sK.text), sK.text.slice(0, 200));
  check("el gerente también puede pedir el resumen", (await call(tM, "GET", "/api/admin/kitchen-summary")).status === 200);
  check("sin sesión: 401", (await call(null, "GET", "/api/admin/kitchen-summary")).status === 401);

  // ----- 3. Pedidos terminados: la cocina solo ve los de hoy --------------------------------------------
  const finK = await call(tK, "GET", "/api/orders?status=DELIVERED,CANCELLED");
  const finM = await call(tM, "GET", "/api/orders?status=DELIVERED,CANCELLED");
  check("gerente ve todos los terminados (incluido el de hace 40 días)", finM.json.some((o: any) => o.id === old.id));
  check("cocina NO ve terminados de días anteriores", finK.status === 200 && !finK.json.some((o: any) => o.id === old.id), `${finK.json.length} pedidos`);
  check("cocina sí ve los terminados de hoy", finK.json.length === 2, `${finK.json.length} pedidos`);
  const actK = await call(tK, "GET", "/api/orders");
  check("cocina ve los pedidos activos de siempre", actK.json.length === 2);
  check("cocina no se cuela pidiendo solo DELIVERED", !(await call(tK, "GET", "/api/orders?status=DELIVERED")).json.some((o: any) => o.id === old.id));

  // ----- 4. Configuración: solo abrir/pausar/demora ----------------------------------------------------
  const s1 = await call(tK, "PATCH", "/api/admin/settings", { storeOpen: false });
  check("cocina cierra el local", s1.status === 200 && s1.json.storeOpen === false);
  check("la respuesta a la cocina trae solo los campos permitidos", Object.keys(s1.json).sort().join() === "deliveryEnabled,pickupEnabled,prepTimeDeliveryMinutes,prepTimePickupMinutes,storeOpen", Object.keys(s1.json).join());
  check("cocina pausa un canal y ajusta la demora", (await call(tK, "PATCH", "/api/admin/settings", { pickupEnabled: false, prepTimePickupMinutes: 25 })).status === 200);
  const mixed = await call(tK, "PATCH", "/api/admin/settings", { storeOpen: true, deliveryFee: 9999 });
  check("cocina: un campo prohibido mezclado con uno permitido se rechaza ENTERO (403)", mixed.status === 403);
  const afterMixed = await prisma.settings.findUnique({ where: { tenantId } });
  check("…y no se guardó nada a medias", afterMixed?.storeOpen === false && afterMixed?.deliveryFee !== 9999);
  for (const body of [{ deliveryFee: 5 }, { storeName: "Hackeado" }, { bankAlias: "x.y.z" }, { mpEnabled: false }, { themeColor: "#000000" }, { banners: [] }, {}]) {
    const r = await call(tK, "PATCH", "/api/admin/settings", body);
    check(`cocina: PATCH ${JSON.stringify(body)} → 403`, r.status === 403, `status ${r.status}`);
  }
  check("cocina: demora fuera de rango → 400", (await call(tK, "PATCH", "/api/admin/settings", { prepTimePickupMinutes: 500 })).status === 400);
  check("cocina: ninguno de esos intentos cambió el local", (await prisma.settings.findUnique({ where: { tenantId } }))?.storeName === "Heladería Demo");
  const sMgr = await call(tM, "PATCH", "/api/admin/settings", { storeOpen: true, deliveryFee: 700 });
  check("gerente: sigue pudiendo cambiar todo y recibe la configuración completa", sMgr.status === 200 && sMgr.json.deliveryFee === 700 && "bankAlias" in sMgr.json);

  // ----- 5. La cocina trabaja la comanda ------------------------------------------------------------------
  check("cocina: avanza un pedido en preparación a Listo", (await call(tK, "PATCH", `/api/admin/orders/${prep.id}`, { status: "READY" })).status === 200);
  const pend = (await prisma.order.findFirstOrThrow({ where: { tenantId, status: "PENDING" } })).id;
  check("cocina: confirma el pedido pendiente", (await call(tK, "PATCH", `/api/admin/orders/${pend}`, { status: "CONFIRMED" })).status === 200);
  check("cocina: registra el cobro", (await call(tK, "PATCH", `/api/admin/orders/${pend}`, { markPaid: true })).status === 200 && (await prisma.payment.findUnique({ where: { orderId: pend } }))?.status === "CONFIRMED");
  check("cocina: cancela con motivo", (await call(tK, "PATCH", `/api/admin/orders/${pend}`, { status: "CANCELLED", cancelReason: "Cliente no responde" })).status === 200);

  // ----- 5b. La cocina solo recibe los datos que usa ---------------------------------------------------
  await prisma.settings.update({ where: { tenantId }, data: { bankAlias: "mi.alias.secreto", mpUserId: "MP-123456" } });
  await prisma.driver.create({ data: { tenantId, name: "Pedro Repartidor", phone: "5493462000000", documentId: "DNI-30111222", address: "Calle Privada 99", licensePlate: "AB123CD", notes: "nota personal" } });
  const pendPay = await prisma.order.findFirstOrThrow({ where: { tenantId }, include: { payment: true }, orderBy: { number: "asc" } });
  const payId = (await prisma.payment.findFirstOrThrow({ where: { order: { tenantId } } })).id;
  await prisma.payment.update({ where: { id: payId }, data: { rawPayload: "RAW-DE-LA-PASARELA", providerRef: "REF-INTERNA-1" } });
  void pendPay;
  const setK = await call(tK, "GET", "/api/admin/settings");
  check("cocina: la configuración trae solo lo que usa la comanda (sin alias, sin Mercado Pago)", setK.status === 200 && !/mi\.alias|MP-123456|mpUserId|bankAlias|mpConnectedAt|stockEnabled|themeColor/.test(setK.text) && setK.json.storeName === "Heladería Demo" && "deliveryFee" in setK.json && "storeOpen" in setK.json, Object.keys(setK.json).join());
  const setM = await call(tM, "GET", "/api/admin/settings");
  check("gerente: la configuración sigue completa", setM.json.bankAlias === "mi.alias.secreto" && setM.json.mpUserId === "MP-123456");
  const drK = await call(tK, "GET", "/api/admin/drivers");
  check("cocina: los repartidores traen nombre y teléfono, NO DNI, dirección, patente ni notas", drK.status === 200 && drK.json.length === 1 && drK.json[0].name === "Pedro Repartidor" && drK.json[0].phone === "5493462000000" && !/DNI-30111222|Calle Privada|AB123CD|nota personal/.test(drK.text));
  check("gerente: los repartidores siguen completos", (await call(tM, "GET", "/api/admin/drivers")).text.includes("DNI-30111222"));
  // Con todos los estados (el pedido cobrado ya quedó cancelado más arriba y no está entre los activos).
  const allStatuses = "/api/orders?status=PENDING,CONFIRMED,IN_PROGRESS,READY,DELIVERED,CANCELLED";
  const ordK = await call(tK, "GET", allStatuses);
  const ordM = await call(tM, "GET", allStatuses);
  check("cocina: los pedidos NO traen el detalle crudo de la pasarela de pago", ordK.status === 200 && !/RAW-DE-LA-PASARELA|REF-INTERNA-1/.test(ordK.text) && ordK.json.some((o: any) => o.payment));
  check("gerente: los pedidos siguen trayendo todo", /RAW-DE-LA-PASARELA/.test(ordM.text));

  // ----- 6. Quién soy -------------------------------------------------------------------------------------
  const meK = await call(tK, "GET", "/api/admin/me");
  check("/me cocina: nombre y rol", meK.json?.name === "Juan Cocina" && meK.json?.role === "KITCHEN", JSON.stringify(meK.json));
  check("/me gerente", (await call(tM, "GET", "/api/admin/me")).json?.role === "MANAGER");
  check("/me soporte de Blend", (await call(tS, "GET", "/api/admin/me")).json?.name === "Soporte de Blend");
  check("/me sin sesión: 401", (await call(null, "GET", "/api/admin/me")).status === 401);
  check("/me: el rol no se puede falsear con un header", (await call(tK, "GET", "/api/admin/me", undefined, { "x-user-role": "MANAGER" })).json?.role === "KITCHEN");

  // ----- 7. Pantallas ---------------------------------------------------------------------------------------
  check("cocina: abre /admin (su dashboard)", (await call(tK, "GET", "/admin")).status === 200);
  check("cocina: /inicio ofrece el panel de cocina", (await call(tK, "GET", "/inicio")).text.includes("Panel de cocina"));
  check("gerente: /inicio ofrece el panel de administración", (await call(tM, "GET", "/inicio")).text.includes("Panel de administración"));
  for (const p of ["/admin/metricas", "/admin/stock", "/admin/pedidos", "/admin/facturacion", "/admin/configuracion", "/admin/configuracion/usuarios", "/admin/marketing", "/admin/productos"]) {
    const r = await call(tK, "GET", p);
    check(`cocina: ${p} → Acceso restringido`, r.status === 307 && r.location.endsWith("/acceso-restringido"), `${r.status} ${r.location}`);
  }
  check("las rutas de la API que usaba el dashboard del gerente siguen cerradas a cocina", (await Promise.all(["/api/admin/billing", "/api/admin/stock/summary", "/api/admin/customers", "/api/admin/inbox", "/api/admin/support", "/api/admin/announcements"].map((p) => call(tK, "GET", p)))).every((r) => r.status === 403));
} catch (err) {
  // Una excepción es una falla: sin esto el script terminaba en TODO OK aunque se hubiera cortado.
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch((e) => console.log("no se pudo borrar", e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-roles3-" } } });
  const leftU = await prisma.user.count({ where: { username: { startsWith: "zz3-" } } });
  results.push(`${left === 0 && leftU === 0 ? "OK  " : "FAIL"} limpieza: locales=${left} usuarios=${leftU} de prueba restantes`);
  if (left !== 0 || leftU !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
