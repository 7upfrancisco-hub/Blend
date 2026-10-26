import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { applyOrderStock } from "../src/lib/stock-orders";

// Variantes de precio de un producto (Simple / Doble / Triple). Crea locales temporales
// (zz-variants-), los prueba contra un `next dev` ya levantado y los borra:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-variants.mts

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
  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const a = await prisma.tenant.create({ data: { slug: `zz-variants-a-${stamp}`, name: "zz variants A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-variants-b-${stamp}`, name: "zz variants B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);
  const mkUser = (tenantId: string, name: string) => prisma.user.create({ data: { tenantId, username: `zzv-${name}-${stamp}`, name: `Nombre ${name}`, passwordHash: hash, role: "MANAGER" } });
  const ua = await mkUser(a.id, "a");
  const ub = await mkUser(b.id, "b");
  const tA = await createSessionToken({ sub: ua.username, tenantId: a.id });
  const tB = await createSessionToken({ sub: ub.username, tenantId: b.id });

  const cat = await prisma.category.create({ data: { tenantId: a.id, name: "Hamburguesas" } });
  const catB = await prisma.category.create({ data: { tenantId: b.id, name: "Otra" } });
  const bacon = await prisma.modifierGroup.create({
    data: { tenantId: a.id, name: "Extras", type: "MULTIPLE", min: 0, max: 2, options: { create: [{ title: "Extra bacon", price: 1500 }] } },
    include: { options: true },
  });
  const extraBacon = bacon.options[0];

  // ----- 1. Crear un producto con variantes por el panel ---------------------------------------------------
  const create = await call(tA, "POST", "/api/admin/products", {
    name: "Golden Brown",
    price: 99999, // se ignora: manda la variante más barata
    discountPrice: 5000, // se ignora con variantes
    categoryId: cat.id,
    modifierGroupIds: [bacon.id],
    variantLabel: "Cantidad de medallones",
    variants: [
      { name: "Simple", price: 15900, active: true },
      { name: "Doble", price: 17800, active: true },
      { name: "Triple", price: 20350, active: true },
    ],
  });
  check("crear con variantes: 201", create.status === 201, `status ${create.status} ${create.text.slice(0, 120)}`);
  const golden = create.json;
  check("el precio del producto queda en la variante más barata", golden?.price === 15900, `price=${golden?.price}`);
  check("el descuento del producto se ignora con variantes", golden?.discountPrice === null, `discountPrice=${golden?.discountPrice}`);
  check("se guarda el título de la elección", golden?.variantLabel === "Cantidad de medallones");

  const list = await call(tA, "GET", "/api/admin/products");
  const gl = list.json?.find((p: any) => p.id === golden.id);
  check("el listado del panel trae las 3 variantes en orden", gl?.variants?.map((v: any) => v.name).join(",") === "Simple,Doble,Triple", JSON.stringify(gl?.variants?.map((v: any) => v.name)));

  // Productos sin variantes: nada cambia.
  const plain = await call(tA, "POST", "/api/admin/products", { name: "Papas", price: 3000, discountPrice: 2500, categoryId: cat.id });
  check("producto sin variantes: igual que antes (precio y descuento)", plain.status === 201 && plain.json.price === 3000 && plain.json.discountPrice === 2500);
  const plainId = plain.json.id as string;

  // Validaciones al crear
  const bad = (variants: unknown[]) => call(tA, "POST", "/api/admin/products", { name: "X", price: 100, categoryId: cat.id, variants });
  check("variantes: todas inactivas → 400", (await bad([{ name: "A", price: 100, active: false }])).status === 400);
  check("variantes: nombres repetidos → 400", (await bad([{ name: "Doble", price: 100 }, { name: "doble", price: 200 }])).status === 400);
  check("variantes: precio 0 → 400", (await bad([{ name: "A", price: 0 }])).status === 400);
  check("variantes: sin nombre → 400", (await bad([{ name: " ", price: 100 }])).status === 400);
  check("variantes: más de 12 → 400", (await bad(Array.from({ length: 13 }, (_, i) => ({ name: `V${i}`, price: 100 })))).status === 400);

  // ----- 2. La carta pública ---------------------------------------------------------------------------------
  const vs = golden.id as string;
  const dbVars = await prisma.productVariant.findMany({ where: { productId: vs }, orderBy: { order: "asc" } });
  const [simple, doble, triple] = dbVars;

  const menu = await call(null, "GET", `/api/${a.slug}/menu`);
  const mg = menu.json?.flatMap((c: any) => c.products).find((p: any) => p.id === vs);
  check("la carta pública trae las variantes", mg?.variants?.length === 3 && mg?.variantLabel === "Cantidad de medallones", JSON.stringify(mg?.variants));
  const mp = menu.json?.flatMap((c: any) => c.products).find((p: any) => p.id === plainId);
  check("la carta: el producto sin variantes trae lista vacía", Array.isArray(mp?.variants) && mp.variants.length === 0);

  // ----- 3. Pedidos (carga manual): precio, opción de precio 0 y reglas --------------------------------------
  const order = (items: unknown[]) =>
    call(tA, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Cli", paymentMethod: "CASH", items });

  const o1 = await order([{ productId: vs, quantity: 2, optionIds: [doble.id, extraBacon.id] }]);
  check("pedido con Doble + extra bacon: 201", o1.status === 201, `${o1.status} ${o1.text.slice(0, 160)}`);
  const item1 = o1.json?.items?.[0];
  check("el ítem guarda el precio de la variante", item1?.price === 17800, `price=${item1?.price}`);
  check("la variante queda como opción de precio 0, primera", item1?.options?.[0]?.name === "Doble" && item1.options[0].price === 0 && item1.options[0].optionId === doble.id, JSON.stringify(item1?.options));
  check("el adicional sigue sumando encima", item1?.options?.some((o: any) => o.name === "Extra bacon" && o.price === 1500));
  check("total = (variante + adicional) × cantidad", o1.json?.total === (17800 + 1500) * 2, `total=${o1.json?.total}`);

  const o2 = await order([{ productId: vs, quantity: 1, optionIds: [simple.id] }]);
  check("Simple sola: total 15900", o2.status === 201 && o2.json.total === 15900, `total=${o2.json?.total}`);

  check("sin elegir variante → 400", (await order([{ productId: vs, quantity: 1 }])).status === 400);
  check("dos variantes a la vez → 400", (await order([{ productId: vs, quantity: 1, optionIds: [simple.id, doble.id] }])).status === 400);
  check("variante de otro producto en un producto sin variantes → 400", (await order([{ productId: plainId, quantity: 1, optionIds: [simple.id] }])).status === 400);
  check("producto sin variantes: sigue igual (precio con descuento)", (await order([{ productId: plainId, quantity: 1 }])).json?.total === 2500);

  // Variante inactiva
  await prisma.productVariant.update({ where: { id: triple.id }, data: { active: false } });
  check("variante inactiva no se puede pedir → 400", (await order([{ productId: vs, quantity: 1, optionIds: [triple.id] }])).status === 400);
  const menu2 = await call(null, "GET", `/api/${a.slug}/menu`);
  const mg2 = menu2.json?.flatMap((c: any) => c.products).find((p: any) => p.id === vs);
  check("la carta oculta la variante inactiva", mg2?.variants?.length === 2);
  await prisma.productVariant.update({ where: { id: triple.id }, data: { active: true } });

  // Otro local no puede usar variantes ajenas
  const prodB = await prisma.product.create({ data: { tenantId: b.id, categoryId: catB.id, name: "De B", price: 100 } });
  void prodB;
  const cross = await call(tB, "POST", "/api/admin/orders", { orderType: "PICKUP", customerFirstName: "Cli", paymentMethod: "CASH", items: [{ productId: vs, quantity: 1, optionIds: [simple.id] }] });
  check("otro local no puede pedir un producto ajeno → 400", cross.status === 400);

  // ----- 4. Pedido público (checkout) ----------------------------------------------------------------------------
  const pub = (phone: string, optionIds?: string[]) =>
    call(null, "POST", `/api/${a.slug}/orders`, {
      orderType: "PICKUP", customerFirstName: "Cli", customerLastName: "Zz", customerPhone: phone, customerEmail: "zz@example.com", paymentMethod: "CASH",
      items: [{ productId: vs, quantity: 1, optionIds }],
    });
  const p1 = await pub("1155550001", [triple.id]);
  check("checkout público con Triple: 201 y total 20350", p1.status === 201 && p1.json?.total === 20350, `${p1.status} total=${p1.json?.total} ${p1.text.slice(0, 120)}`);
  check("checkout público: el seguimiento muestra la variante", p1.json?.items?.[0]?.options?.[0]?.name === "Triple");
  check("checkout público sin variante → 400", (await pub("1155550002")).status === 400);

  // ----- 5. Descuento directo sobre el producto ------------------------------------------------------------------
  const disc = await prisma.discount.create({ data: { tenantId: a.id, kind: "DIRECT", title: "10% Golden", target: "PRODUCT", productId: vs, valueType: "PERCENT", value: 10 } });
  const od = await order([{ productId: vs, quantity: 1, optionIds: [doble.id] }]);
  check("descuento directo del 10% se aplica sobre el precio de la variante", od.json?.total === 17800 - 1780, `total=${od.json?.total}`);
  await prisma.discount.delete({ where: { id: disc.id } });

  // ----- 6. Editar un pedido (comanda): conservar y agregar líneas con variante -------------------------------
  const orderId = o1.json.id as string;
  const keepId = o1.json.items[0].id as string;
  const edit = await call(tA, "POST", `/api/admin/orders/${orderId}/items`, {
    lines: [{ keepItemId: keepId, quantity: 1 }, { productId: vs, quantity: 1, optionIds: [triple.id] }],
  });
  check("editar pedido: conservar la línea y agregar otra con variante", edit.status === 200, `${edit.status} ${edit.text.slice(0, 160)}`);
  check("editar pedido: total recalculado", edit.json?.total === 19300 + 20350, `total=${edit.json?.total}`);
  check("editar pedido: la línea conservada mantiene su variante", edit.json?.items?.some((i: any) => i.options.some((o: any) => o.name === "Doble")));
  const editBad = await call(tA, "POST", `/api/admin/orders/${orderId}/items`, { lines: [{ productId: vs, quantity: 1 }] });
  check("editar pedido: línea nueva sin variante → 400", editBad.status === 400);

  // ----- 7. Stock: un pedido con variante se entrega sin romper el descuento --------------------------------
  await prisma.order.update({ where: { id: o2.json.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
  let stockOk = false;
  try {
    stockOk = (await applyOrderStock(o2.json.id, a.id)) === "applied";
  } catch (e) {
    check("stock: el descuento no lanza con una variante en el pedido", false, String(e));
  }
  check("stock: pedido con variante se descuenta sin error", stockOk);

  // ----- 8. Editar el producto: ids, precio "desde", descuento --------------------------------------------------
  const ids = (await prisma.productVariant.findMany({ where: { productId: vs }, orderBy: { order: "asc" } })).map((v) => v.id);
  const patch = await call(tA, "PATCH", `/api/admin/products/${vs}`, {
    price: 1,
    variants: [
      { id: ids[1], name: "Doble", price: 18500, active: true },
      { id: ids[0], name: "Simple", price: 16500, active: true },
      { name: "Cuádruple", price: 24000, active: true },
    ],
  });
  check("editar variantes: 200", patch.status === 200, `${patch.status} ${patch.text.slice(0, 120)}`);
  const after = await prisma.productVariant.findMany({ where: { productId: vs }, orderBy: { order: "asc" } });
  check("editar: se respetan el nuevo orden y los precios", after.map((v) => `${v.name}:${v.price}`).join(",") === "Doble:18500,Simple:16500,Cuádruple:24000", after.map((v) => `${v.name}:${v.price}`).join(","));
  check("editar: las variantes existentes conservan su id", after[0].id === ids[1] && after[1].id === ids[0]);
  check("editar: la que ya no viene se borra (Triple)", !after.some((v) => v.id === ids[2]));
  const gp = await prisma.product.findUniqueOrThrow({ where: { id: vs } });
  check("editar: el precio del producto sigue a la más barata", gp.price === 16500, `price=${gp.price}`);

  const patchFlag = await call(tA, "PATCH", `/api/admin/products/${vs}`, { available: false });
  const afterFlag = await prisma.productVariant.count({ where: { productId: vs } });
  check("PATCH solo con 'available' no toca las variantes", patchFlag.status === 200 && afterFlag === 3);
  await call(tA, "PATCH", `/api/admin/products/${vs}`, { available: true });

  const patchDup = await call(tA, "PATCH", `/api/admin/products/${vs}`, { variants: [{ name: "A", price: 1 }, { name: "a", price: 2 }] });
  check("editar: nombres repetidos → 400", patchDup.status === 400);
  const patchOff = await call(tA, "PATCH", `/api/admin/products/${vs}`, { variants: [{ name: "A", price: 1, active: false }] });
  check("editar: todas inactivas → 400", patchOff.status === 400);
  check("editar: un 400 no deja la mitad guardada", (await prisma.productVariant.count({ where: { productId: vs } })) === 3);

  const patchOther = await call(tB, "PATCH", `/api/admin/products/${vs}`, { variants: [{ name: "Hack", price: 1 }] });
  check("otro local no puede editar las variantes → 404", patchOther.status === 404);
  check("…y no las modificó", (await prisma.productVariant.count({ where: { productId: vs, name: "Hack" } })) === 0);

  // Quitar todas las variantes: vuelve a ser un producto de un solo precio.
  const patchNone = await call(tA, "PATCH", `/api/admin/products/${vs}`, { price: 17000, variants: [] });
  const gn = await prisma.product.findUniqueOrThrow({ where: { id: vs } });
  check("quitar todas las variantes: vuelve al precio único", patchNone.status === 200 && gn.price === 17000 && gn.variantLabel === null && (await prisma.productVariant.count({ where: { productId: vs } })) === 0, `price=${gn.price} label=${gn.variantLabel}`);
  const oAfter = await order([{ productId: vs, quantity: 1 }]);
  check("sin variantes se pide como un producto común", oAfter.status === 201 && oAfter.json.total === 17000);

  // Borrar el producto no rompe los pedidos que ya tenía
  const del = await call(tA, "DELETE", `/api/admin/products/${vs}`);
  const keptOrder = await prisma.order.findUnique({ where: { id: o2.json.id }, include: { items: { include: { options: true } } } });
  check("borrar el producto conserva el pedido con su variante", del.status === 204 && keptOrder?.items[0]?.options[0]?.name === "Simple");
} catch (e) {
  results.push("FAIL excepción: " + (e as Error).stack);
  failed++;
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => results.push("limpieza falló: " + e));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-variants-" } } });
  results.push(`limpieza: locales zz-variants- restantes = ${left}`);
  console.log(results.join("\n"));
  console.log(failed === 0 ? `\nTODO OK (${results.filter((r) => r.startsWith("OK")).length} chequeos)` : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
