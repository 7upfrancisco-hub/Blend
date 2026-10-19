import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { canAccess } from "../src/lib/permissions";
import { buildComandaTicket, buildClienteTicket } from "../src/lib/escpos";

// Roles y permisos, etapa 6: clientes para atención (buscar y contactar, sin cifras comerciales) y
// tickets de la comanda. Crea locales temporales (zz-roles6-), los prueba contra un `next dev` ya
// levantado y los borra:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-etapa6.mts

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();

async function call(token: string | null, method: string, path: string) {
  const headers: Record<string, string> = {};
  if (token) headers.cookie = `${SESSION_COOKIE}=${token}`;
  const res = await fetch(BASE + path, { method, headers, redirect: "manual" });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, location: res.headers.get("location") ?? "" };
}

const tenantIds: string[] = [];
try {
  // ----- 1. Tickets: la comanda de cocina no lleva plata; el comprobante de atención sí -------------------------
  const order: any = {
    id: "x", number: 42, orderType: "DELIVERY", customerFirstName: "Ana", customerLastName: "Pérez", customerPhone: "5493462111111", customerEmail: null,
    deliveryAddress: "Belgrano 123", deliveryFee: 800, total: 12345, status: "CONFIRMED", extraDelayMinutes: 0, notes: null, cancelReason: null,
    items: [{ id: "i1", productId: "p", productName: "Cuarto kilo", price: 5555, quantity: 2, notes: null, options: [{ id: "o1", name: "Chocolate", price: 777 }] }],
    payment: null, driverId: null, driver: null, couponRedemption: null, discountApplications: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  const store = { name: "Heladería Demo", address: "San Martín 1", phone: "3462000000" };
  const kitchenTicket = buildComandaTicket(order, store);
  check("ticket de cocina: sin signo $ ni ningún importe (ni total, ni precio, ni envío, ni adicionales)", !/\$/.test(kitchenTicket) && !/12\.?345|5\.?555|11\.?110|777|800/.test(kitchenTicket));
  check("ticket de cocina: trae lo que la cocina necesita (producto, cantidad, número, canal)", /2x Cuarto kilo/.test(kitchenTicket) && /Chocolate/.test(kitchenTicket) && /D #42/.test(kitchenTicket) && /ENVIO/.test(kitchenTicket));
  const clientTicket = buildClienteTicket(order, store);
  check("comprobante de atención: incluye el importe del pedido", /12\.?345/.test(clientTicket));

  // ----- 2. Reglas puras ---------------------------------------------------------------------------------------------
  check("cocina: GET de la búsqueda de clientes permitido; ni POST ni DELETE", canAccess("KITCHEN", "GET", "/api/admin/customers-lookup") && !canAccess("KITCHEN", "POST", "/api/admin/customers-lookup") && !canAccess("KITCHEN", "DELETE", "/api/admin/customers-lookup"));
  check("cocina: abre /admin/clientes, pero no la API de clientes completa ni sus detalles", canAccess("KITCHEN", "GET", "/admin/clientes") && !canAccess("KITCHEN", "GET", "/api/admin/customers") && !canAccess("KITCHEN", "GET", "/api/admin/customers/abc"));
  check("cocina: no abre subpáginas de clientes", !canAccess("KITCHEN", "GET", "/admin/clientes/exportar"));

  // ----- 3. Datos -------------------------------------------------------------------------------------------------------
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const a = await prisma.tenant.create({ data: { slug: `zz-roles6-a-${stamp}`, name: "zz roles6 A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-roles6-b-${stamp}`, name: "zz roles6 B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  const mkUser = (tenantId: string, name: string, role: "MANAGER" | "KITCHEN") => prisma.user.create({ data: { tenantId, username: `zz6-${name}-${stamp}`, name: `Nombre ${name}`, passwordHash: hash, role } });
  const manager = await mkUser(a.id, "g", "MANAGER");
  const kitchen = await mkUser(a.id, "c", "KITCHEN");
  const tok = (u: { username: string }, tenantId: string) => createSessionToken({ sub: u.username, tenantId });
  const tM = await tok(manager, a.id);
  const tK = await tok(kitchen, a.id);

  const period = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
  let n = 0;
  const mkCustomer = (tenantId: string, firstName: string, lastName: string, phone: string) => prisma.customer.create({ data: { tenantId, firstName, lastName, phone, email: `${firstName.toLowerCase()}@ejemplo.com` } });
  async function mkOrder(tenantId: string, customerId: string, o: { address?: string; notes?: string; total: number; ageMin: number }) {
    return prisma.order.create({
      data: {
        tenantId, customerId, number: ++n, numberPeriod: period, orderType: o.address ? "DELIVERY" : "PICKUP", deliveryAddress: o.address ?? null, notes: o.notes ?? null,
        customerFirstName: "x", customerLastName: "y", customerPhone: "5491100000000", total: o.total, status: "DELIVERED", createdAt: new Date(Date.now() - o.ageMin * 60_000),
      },
    });
  }
  const ana = await mkCustomer(a.id, "Ana", "Pérez", "5493462111111");
  const anabela = await mkCustomer(a.id, "Anabela", "Gómez", "5493462222222");
  const beto = await mkCustomer(a.id, "Beto", "Ruiz", "5493462333333");
  await mkOrder(a.id, ana.id, { address: "Belgrano 123", notes: "Tocar timbre 2B", total: 7000, ageMin: 60 });
  await mkOrder(a.id, ana.id, { address: "Belgrano 123", notes: "Tocar timbre 2B", total: 8000, ageMin: 50 });
  await mkOrder(a.id, ana.id, { address: "Mitre 45", total: 9000, ageMin: 40 });
  await mkOrder(a.id, ana.id, { address: "Sarmiento 9", notes: "Perro bravo", total: 100, ageMin: 30 });
  await mkOrder(a.id, ana.id, { address: "Alsina 7", total: 100, ageMin: 20 }); // la 4ª dirección distinta: no debe aparecer (tope 3)
  await mkOrder(a.id, beto.id, { total: 5000, ageMin: 10 }); // solo retiro: sin dirección
  for (let i = 0; i < 25; i++) await mkCustomer(a.id, "Zeta", `Número${i}`, `54934629${String(i).padStart(5, "0")}`);
  const anaB = await mkCustomer(b.id, "Ana", "DeOtroLocal", "5493462999999");
  void anaB;

  // ----- 4. Búsqueda ------------------------------------------------------------------------------------------------------
  check("sin sesión: 401", (await call(null, "GET", "/api/admin/customers-lookup?search=ana")).status === 401);
  const s1 = await call(tK, "GET", "/api/admin/customers-lookup?search=ana");
  check("cocina busca por nombre (sin distinguir mayúsculas)", s1.status === 200 && s1.json.map((c: any) => c.firstName).sort().join() === "Ana,Anabela", JSON.stringify(s1.json?.map?.((c: any) => c.firstName)));
  const anaRow = s1.json.find((c: any) => c.firstName === "Ana");
  check("trae nombre, teléfono y las direcciones más recientes (máx. 3, sin repetir)", anaRow.phone === "5493462111111" && anaRow.addresses.join("|") === "Alsina 7|Sarmiento 9|Mitre 45", anaRow.addresses.join("|"));
  check("trae las observaciones de entrega recientes (sin repetir)", anaRow.notes.join("|") === "Perro bravo|Tocar timbre 2B", anaRow.notes.join("|"));
  check("la búsqueda por apellido y por teléfono también anda", (await call(tK, "GET", "/api/admin/customers-lookup?search=g%C3%B3mez")).json.length === 1 && (await call(tK, "GET", "/api/admin/customers-lookup?search=3462333")).json[0].firstName === "Beto");
  check("un cliente que solo retiró aparece, sin direcciones", (await call(tK, "GET", "/api/admin/customers-lookup?search=beto")).json[0].addresses.length === 0);
  check("NUNCA trae cifras ni datos comerciales: ni mail, ni cantidad de pedidos, ni gasto, ni fechas, ni fidelización", s1.json.every((c: any) => Object.keys(c).sort().join() === "addresses,firstName,id,lastName,notes,phone") && !/email|ejemplo\.com|orders|spent|total|loyalty|consent|segment|7000|8000|9000/i.test(s1.text), Object.keys(s1.json[0]).join());
  check("no se puede listar la base: sin búsqueda o con menos de 3 caracteres → 400", (await call(tK, "GET", "/api/admin/customers-lookup")).status === 400 && (await call(tK, "GET", "/api/admin/customers-lookup?search=an")).status === 400 && (await call(tK, "GET", "/api/admin/customers-lookup?search=%20%20%20")).status === 400);
  const cap = await call(tK, "GET", "/api/admin/customers-lookup?search=zeta");
  check("con muchos resultados devuelve como máximo 20", cap.status === 200 && cap.json.length === 20, `${cap.json?.length}`);
  check("no trae clientes de OTRO local", !(await call(tK, "GET", "/api/admin/customers-lookup?search=DeOtroLocal")).json.length && !s1.text.includes("DeOtroLocal"));
  check("el gerente también puede usarla", (await call(tM, "GET", "/api/admin/customers-lookup?search=ana")).status === 200);

  // ----- 5. Todo lo demás de clientes sigue cerrado a la cocina -----------------------------------------------------------------
  const closed = ["/api/admin/customers", `/api/admin/customers/${ana.id}`, "/api/admin/reports/clientes", "/api/admin/marketing/segments", "/api/admin/marketing/campaigns", "/api/admin/loyalty", "/api/admin/intelligence"];
  const closedRes = await Promise.all(closed.map((p) => call(tK, "GET", p)));
  check("cocina: listado de clientes, ficha con historial, reportes, marketing, fidelización e inteligencia → 403", closedRes.every((r) => r.status === 403), closedRes.map((r) => r.status).join(","));
  check("cocina no puede editar ni borrar clientes (403)", (await call(tK, "DELETE", `/api/admin/customers/${ana.id}`)).status === 403 && (await call(tK, "PATCH", `/api/admin/customers/${ana.id}`)).status === 403 && (await prisma.customer.count({ where: { id: ana.id } })) === 1);

  // ----- 6. Pantallas ----------------------------------------------------------------------------------------------------------------
  const pageK = await call(tK, "GET", "/admin/clientes");
  check("cocina abre /admin/clientes y recibe la versión de atención (sin las columnas del gerente)", pageK.status === 200 && !/Total gastado|Pedidos<|Ticket/.test(pageK.text));
  const pageM = await call(tM, "GET", "/admin/clientes");
  check("el gerente sigue abriendo /admin/clientes", pageM.status === 200);
  check("cocina no abre subpáginas de clientes", (await call(tK, "GET", "/admin/clientes/algo")).location.endsWith("/acceso-restringido"));
} catch (err) {
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-roles6-" } } });
  const leftU = await prisma.user.count({ where: { username: { startsWith: "zz6-" } } });
  results.push(`${left === 0 && leftU === 0 ? "OK  " : "FAIL"} limpieza: locales=${left} usuarios=${leftU} de prueba restantes`);
  if (left !== 0 || leftU !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
