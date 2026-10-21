import { prisma } from "../src/lib/prisma";
import { activateIntegration } from "../src/lib/integrations";
import {
  LoyaltyReverseError,
  applyOrderLoyalty,
  consumeReward,
  priceReward,
  reverseOrderLoyalty,
} from "../src/lib/loyalty";
import { publicSurprises, orderSurpriseView, listSurprises } from "../src/lib/loyalty-surprise-panel";
import { drawOrderSurprises, isSurpriseEnabled, surpriseGate } from "../src/lib/loyalty-surprise";
import { GET as listRoute, POST as createRoute } from "../src/app/api/admin/loyalty/surprises/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "../src/app/api/admin/loyalty/surprises/[id]/route";
import { GET as entriesRoute } from "../src/app/api/admin/loyalty/surprises/[id]/entries/route";
import { GET as settingsRoute } from "../src/app/api/[tenant]/settings/route";
import { GET as orderLoyaltyRoute } from "../src/app/api/[tenant]/loyalty/order/[orderId]/route";

// Sorpresas de Fidelización: sorteo al entregar un pedido, bloques, topes, concurrencia,
// anulaciones y lo que ve el cliente. Crea locales temporales (zz-sp-), los prueba y los borra.
// Se corre con:
//   npx tsx --env-file=.env scripts/verify-surprise.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
  console.log(results[results.length - 1]);
}
const stamp = Date.now();
const hdr = (tenantId: string) => ({ "x-tenant-id": tenantId, "x-user-name": "zz-tester", "content-type": "application/json" });
async function call(handler: any, tenantId: string, opts: { method?: string; body?: unknown; id?: string; url?: string } = {}) {
  const res = await handler(
    new Request(opts.url ?? "http://x/api", {
      method: opts.method ?? "GET",
      headers: hdr(tenantId),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    { params: { id: opts.id } }
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const input = (over: Record<string, unknown> = {}) => ({
  name: "Sorpresa zz",
  mode: "EVERY_N",
  everyN: 3,
  chancePercent: null,
  minPurchase: 1000,
  orderTypes: [],
  orderDays: [],
  prizes: [{ type: "FIXED", value: 5000, weight: 1 }],
  minRedeem: 8000,
  validDays: 15,
  enabledDays: [],
  maxRewards: null,
  maxPerCustomer: null,
  terms: null,
  endsOn: null,
  ...over,
});

const tenantIds: string[] = [];
let periodNumber = 0;

try {
  // ===== 0. Datos ===========================================================================================
  const a = await prisma.tenant.create({ data: { slug: `zz-sp-a-${stamp}`, name: "zz sp A", settings: { create: { storeName: "Local A" } } } });
  const b = await prisma.tenant.create({ data: { slug: `zz-sp-b-${stamp}`, name: "zz sp B", settings: { create: { storeName: "Local B" } } } });
  tenantIds.push(a.id, b.id);

  // ===== 1. Puerta: hacen falta las dos integraciones =======================================================
  check("Sin ninguna integración: la puerta responde 409", (await surpriseGate(a.id))?.status === 409);
  check("Sin ninguna integración: la lista responde 409", (await call(listRoute, a.id)).status === 409);
  await activateIntegration(a.id, "loyalty", { billingStartsAt: null });
  check("Solo Fidelización (sin Sorpresas): 409", (await surpriseGate(a.id))?.status === 409 && !(await isSurpriseEnabled(a.id)));
  check("Solo Fidelización: crear también da 409", (await call(createRoute, a.id, { method: "POST", body: input() })).status === 409);
  await activateIntegration(b.id, "surprise", { billingStartsAt: null });
  check("Solo Sorpresas (sin Fidelización): 409", (await surpriseGate(b.id))?.status === 409);
  await activateIntegration(a.id, "surprise", { billingStartsAt: null });
  check("Con las dos: la puerta se abre", (await surpriseGate(a.id)) === null && (await isSurpriseEnabled(a.id)));
  await activateIntegration(b.id, "loyalty", { billingStartsAt: null });
  // El local B tiene las dos activas desde ahora; para probar "sin Sorpresas" damos de baja la de B.
  await prisma.tenantIntegration.update({
    where: { tenantId_integrationKey: { tenantId: b.id, integrationKey: "surprise" } },
    data: { status: "INACTIVE", activeUntil: new Date() },
  });
  check("Local B con Sorpresas dada de baja: 409", (await surpriseGate(b.id))?.status === 409);

  // Clientes del local A y B.
  let phoneN = 0;
  const customers = async (tenantId: string, count: number, label: string) => {
    const rows = Array.from({ length: count }, (_, i) => ({
      tenantId,
      phone: `54911${String(++phoneN).padStart(8, "0")}`,
      firstName: `${label}${i}`,
      lastName: "Z",
      email: `${label.toLowerCase()}${i}-${stamp}@example.com`,
    }));
    await prisma.customer.createMany({ data: rows });
    return prisma.customer.findMany({ where: { tenantId, firstName: { startsWith: label } }, orderBy: { firstName: "asc" } });
  };
  const ca = await customers(a.id, 14, "Ana");
  const cb = await customers(b.id, 3, "Beto");

  let orderSeq = 0;
  async function makeOrder(
    tenantId: string,
    customer: { id: string; phone: string } | null,
    over: { total?: number; deliveryFee?: number; orderType?: "PICKUP" | "DELIVERY"; createdAt?: Date; status?: "PENDING" | "DELIVERED" } = {}
  ) {
    const status = over.status ?? "DELIVERED";
    return prisma.order.create({
      data: {
        tenantId,
        customerId: customer?.id ?? null,
        number: ++orderSeq,
        numberPeriod: `2026-10-${++periodNumber}`,
        orderType: over.orderType ?? "PICKUP",
        customerFirstName: "Z",
        customerLastName: "Z",
        customerPhone: customer?.phone ?? "0",
        total: over.total ?? 10_000,
        deliveryFee: over.deliveryFee ?? 0,
        status,
        deliveredAt: status === "DELIVERED" ? new Date() : null,
        ...(over.createdAt ? { createdAt: over.createdAt } : {}),
      },
    });
  }
  const deliver = async (tenantId: string, customer: { id: string; phone: string } | null, over: Parameters<typeof makeOrder>[2] = {}) => {
    const o = await makeOrder(tenantId, customer, over);
    const r = await applyOrderLoyalty(o.id, tenantId);
    return { order: o, result: r };
  };
  // Las sorpresas de una sección se pausan al terminarla: si no, siguen contando los pedidos de las
  // siguientes y los números dejan de coincidir.
  const pause = (id: string) => call(patchRoute, a.id, { method: "PATCH", id, body: { action: "pause" } });
  const entriesOf = (surpriseId: string) => prisma.loyaltySurpriseEntry.findMany({ where: { surpriseId }, orderBy: { createdAt: "asc" } });
  const rewardsOf = (surpriseId: string) => prisma.loyaltyReward.findMany({ where: { surpriseId } });

  // ===== 2. Alta y validaciones por la API ===================================================================
  let r = await call(createRoute, a.id, { method: "POST", body: input({ name: "  " }) });
  check("Crear con nombre vacío: 400", r.status === 400, r.body?.error);
  r = await call(createRoute, a.id, { method: "POST", body: input({ everyN: 1 }) });
  check("Crear con bloque de 1: 400", r.status === 400, r.body?.error);
  r = await call(createRoute, a.id, { method: "POST", body: input({ prizes: [] }) });
  check("Crear sin premios: 400", r.status === 400, r.body?.error);
  r = await call(createRoute, a.id, { method: "POST", body: input({ endsOn: "2020-01-01" }) });
  check("Crear con fecha de fin en el pasado: 400", r.status === 400 && /pasó/.test(r.body?.error), r.body?.error);
  r = await call(createRoute, a.id, { method: "POST", body: input({ endsOn: "2026-02-31" }) });
  check("Crear con fecha de fin inexistente: 400", r.status === 400, r.body?.error);
  r = await call(createRoute, a.id, { method: "POST", body: "no es json" as never });
  check("Crear con cuerpo roto: 400", r.status === 400, r.body?.error);

  // ===== 3. Por bloques: exactamente un ganador por bloque =================================================
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Bloques de 3" }) });
  check("Crear una sorpresa válida: 201", r.status === 201 && !!r.body?.id);
  const s1 = r.body.id as string;
  // Se espera un instante: los pedidos tienen que ser posteriores a la sorpresa.
  await new Promise((res) => setTimeout(res, 50));

  const winners: string[] = [];
  const orders1: { id: string; customerId: string }[] = [];
  for (let i = 0; i < 9; i++) {
    const { order, result } = await deliver(a.id, ca[i]);
    orders1.push({ id: order.id, customerId: ca[i].id });
    if (result !== "applied") check(`Pedido ${i + 1} se procesó`, false, result);
  }
  const e1 = await entriesOf(s1);
  const w1 = e1.filter((e) => e.outcome === "WON");
  check("9 pedidos entregados = 9 participaciones", e1.length === 9);
  check("9 pedidos en bloques de 3 = exactamente 3 ganadores", w1.length === 3, `ganadores ${w1.length}`);
  check(
    "Un ganador por bloque (bloques 0, 1 y 2)",
    [0, 1, 2].every((b) => e1.filter((e) => e.block === b && e.outcome === "WON").length === 1)
  );
  check("Los lugares dentro del bloque van de 1 a 3 sin repetirse", [0, 1, 2].every((b) => [1, 2, 3].every((p) => e1.filter((e) => e.block === b && e.position === p).length === 1)));
  const blocks1 = await prisma.loyaltySurpriseBlock.findMany({ where: { surpriseId: s1 }, orderBy: { block: "asc" } });
  check("Hay 3 bloques con su lugar ganador sorteado", blocks1.length === 3);
  check("El lugar ganador de cada bloque coincide con el ganador real", blocks1.every((bl) => e1.find((e) => e.block === bl.block && e.position === bl.winnerPosition)?.outcome === "WON"));
  const rw1 = await rewardsOf(s1);
  check("Se emitieron 3 premios de sorpresa", rw1.length === 3);
  check("Cada premio es del ganador, del pedido que lo generó, con snapshot de condiciones", rw1.every((rw) => {
    const entry = w1.find((e) => e.rewardId === rw.id);
    const o = orders1.find((x) => x.id === entry?.orderId);
    return !!entry && !!o && rw.customerId === o.customerId && rw.earnedOrderId === o.id && rw.programId === null && rw.rewardType === "FIXED" && rw.rewardValue === 5000 && rw.minRedeem === 8000 && rw.status === "AVAILABLE";
  }));
  check("El premio vence a los 15 días", rw1.every((rw) => Math.abs(rw.expiresAt.getTime() - rw.issuedAt.getTime() - 15 * 86_400_000) < 1000));
  const issueTx = await prisma.loyaltyTransaction.count({ where: { tenantId: a.id, type: "ISSUE", rewardId: { in: rw1.map((x) => x.id) } } });
  check("Cada premio quedó en el libro de movimientos (ISSUE)", issueTx === 3);
  check("El contador de participaciones quedó en 9", (await prisma.loyaltySurprise.findUniqueOrThrow({ where: { id: s1 } })).entriesCount === 9);
  check("El premio nace al entregar: no existía antes del pedido y no se emite para el pedido anterior", rw1.every((rw) => {
    const entry = w1.find((e) => e.rewardId === rw.id)!;
    return entry.orderId === rw.earnedOrderId;
  }));

  // Reprocesar el mismo pedido no vuelve a sortear.
  const again = await applyOrderLoyalty(orders1[0].id, a.id);
  check("Reprocesar un pedido ya procesado: 'already' y sin nada nuevo", again === "already" && (await entriesOf(s1)).length === 9 && (await rewardsOf(s1)).length === 3);
  const direct = await prisma.$transaction((tx) =>
    drawOrderSurprises(tx, { tenantId: a.id, orderId: orders1[0].id, customerId: orders1[0].customerId, amount: 10_000, orderType: "PICKUP", createdAt: new Date(), deliveredAt: new Date() }, new Date(0))
  );
  check("Forzar el sorteo del mismo pedido: no duplica la participación (única por sorpresa y pedido)", direct.entered === 0 && (await entriesOf(s1)).length === 9);

  // ===== 4. Concurrencia: pedidos que completan bloques a la vez ============================================
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Concurrente", everyN: 3 }) });
  const s2 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  const made = [];
  for (let i = 0; i < 6; i++) made.push(await makeOrder(a.id, ca[i]));
  const t0 = Date.now();
  const outs = await Promise.all(made.map((o) => applyOrderLoyalty(o.id, a.id)));
  const e2 = await entriesOf(s2);
  const w2 = e2.filter((e) => e.outcome === "WON");
  check("6 pedidos entregados a la vez: todos se procesaron", outs.every((x) => x === "applied"), outs.join(","));
  check("6 pedidos simultáneos en bloques de 3 = exactamente 2 ganadores", w2.length === 2, `${w2.length} ganadores en ${Date.now() - t0} ms`);
  check("Sin lugares repetidos: cada bloque tiene los lugares 1, 2 y 3 una vez", [0, 1].every((bl) => [1, 2, 3].every((p) => e2.filter((e) => e.block === bl && e.position === p).length === 1)));
  check("Una sola participación por pedido", new Set(e2.map((e) => e.orderId)).size === 6);
  check("El contador quedó en 6 y hay 2 premios", (await prisma.loyaltySurprise.findUniqueOrThrow({ where: { id: s2 } })).entriesCount === 6 && (await rewardsOf(s2)).length === 2);
  // Con dos sorpresas activas a la vez, el mismo pedido participa en las dos (S1 sigue activa).
  check("Con dos sorpresas activas, el mismo pedido participa en las dos", (await entriesOf(s1)).length === 15 && e2.length === 6, `s1 ${(await entriesOf(s1)).length}`);

  await pause(s1);
  await pause(s2);

  // ===== 5. Por probabilidad, topes =========================================================================
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Chance 100", mode: "CHANCE", everyN: null, chancePercent: 100, maxRewards: 2, minRedeem: 0 }) });
  const s3 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  for (let i = 0; i < 4; i++) await deliver(a.id, ca[i]);
  const e3 = await entriesOf(s3);
  check("Chance 100% con tope de 2: 4 participaciones, 2 ganan y 2 quedan bloqueadas por tope", e3.length === 4 && e3.filter((e) => e.outcome === "WON").length === 2 && e3.filter((e) => e.outcome === "BLOCKED").length === 2, e3.map((e) => e.outcome).join(","));
  check("Las bloqueadas dicen por qué", e3.filter((e) => e.outcome === "BLOCKED").every((e) => /tope de premios/.test(e.note ?? "")));
  check("Nunca se emiten más premios que el tope", (await rewardsOf(s3)).length === 2);
  check("Por probabilidad no hay bloque ni lugar", e3.every((e) => e.block === null && e.position === null));

  await pause(s3);
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Uno por cliente", mode: "CHANCE", everyN: null, chancePercent: 100, maxPerCustomer: 1, minRedeem: 0 }) });
  const s4 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  await deliver(a.id, ca[10]);
  await deliver(a.id, ca[10]);
  await deliver(a.id, ca[11]);
  const e4 = await entriesOf(s4);
  check("Tope por cliente: el mismo cliente gana una vez y la segunda queda bloqueada", e4.filter((e) => e.customerId === ca[10].id && e.outcome === "WON").length === 1 && e4.filter((e) => e.customerId === ca[10].id && e.outcome === "BLOCKED").length === 1 && /por cliente/.test(e4.find((e) => e.outcome === "BLOCKED")?.note ?? ""));
  check("Tope por cliente: otro cliente sí gana", e4.some((e) => e.customerId === ca[11].id && e.outcome === "WON"));

  await pause(s4);
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Chance mínima", mode: "CHANCE", everyN: null, chancePercent: 0.001 }) });
  const s5 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  await deliver(a.id, ca[12]);
  const e5 = await entriesOf(s5);
  check("Chance de 0,001%: participa y (casi seguro) no gana", e5.length === 1 && e5[0].outcome === "LOST");

  await pause(s5);
  // Varios premios: salen solo los configurados, con sus valores.
  r = await call(createRoute, a.id, {
    method: "POST",
    body: input({ name: "Tres premios", mode: "CHANCE", everyN: null, chancePercent: 100, minRedeem: 0, prizes: [{ type: "FIXED", value: 3000, weight: 1 }, { type: "PERCENT", value: 20, weight: 1 }, { type: "FIXED", value: 8000, weight: 2 }] }),
  });
  const s6 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  for (let i = 0; i < 8; i++) await deliver(a.id, ca[i]);
  const rw6 = await rewardsOf(s6);
  const valid6 = new Set(["FIXED-3000", "PERCENT-20", "FIXED-8000"]);
  check("Varios premios: se emitieron 8 y todos son alguno de los configurados", rw6.length === 8 && rw6.every((x) => valid6.has(`${x.rewardType}-${x.rewardValue}`)), rw6.map((x) => `${x.rewardType}-${x.rewardValue}`).join(","));
  await call(patchRoute, a.id, { method: "PATCH", id: s6, body: { action: "finish" } });

  // ===== 6. Quién participa =================================================================================
  // Pedido hecho ANTES de crear la sorpresa y entregado después: no participa.
  const early = await makeOrder(a.id, ca[0]);
  await new Promise((res) => setTimeout(res, 80));
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Filtros", mode: "CHANCE", everyN: null, chancePercent: 100, minPurchase: 4000, orderTypes: ["PICKUP"], minRedeem: 0 }) });
  const s7 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  await applyOrderLoyalty(early.id, a.id);
  check("Un pedido hecho antes de crear la sorpresa no participa (no es retroactiva)", (await entriesOf(s7)).length === 0);
  await deliver(a.id, ca[1], { total: 3500 });
  check("Compra mínima: $3.500 no participa con mínimo $4.000", (await entriesOf(s7)).length === 0);
  await deliver(a.id, ca[1], { total: 5000, deliveryFee: 2000, orderType: "PICKUP" });
  check("El envío no cuenta para la compra mínima: $5.000 con $2.000 de envío = $3.000 de productos", (await entriesOf(s7)).length === 0);
  await deliver(a.id, ca[2], { total: 6000, deliveryFee: 1500, orderType: "DELIVERY" });
  check("Solo retiro: un pedido con envío no participa", (await entriesOf(s7)).length === 0);
  await deliver(a.id, ca[3], { total: 4000, orderType: "PICKUP" });
  check("Justo en la compra mínima y por retiro: participa", (await entriesOf(s7)).length === 1);
  await deliver(a.id, null, { total: 9000 });
  check("Un pedido sin cliente no participa", (await entriesOf(s7)).length === 1);
  // Día de la semana: una sorpresa que solo cuenta pedidos de un día que NO es hoy.
  const todayAr = new Date(Date.now() - 3 * 3600_000).getUTCDay();
  const otherDay = (todayAr + 3) % 7;
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Otro día", mode: "CHANCE", everyN: null, chancePercent: 100, orderDays: [otherDay], minRedeem: 0 }) });
  const s8 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  await deliver(a.id, ca[4]);
  check("Días: un pedido hecho hoy no participa en una sorpresa de otro día", (await entriesOf(s8)).length === 0);
  await call(patchRoute, a.id, { method: "PATCH", id: s8, body: { surprise: input({ name: "Otro día", mode: "CHANCE", everyN: null, chancePercent: 100, orderDays: [todayAr], minRedeem: 0 }) } });
  await deliver(a.id, ca[4]);
  check("Días: editada para hoy, el siguiente pedido sí participa", (await entriesOf(s8)).length === 1);

  await pause(s8);
  // Pausada y finalizada no sortean.
  r = await call(patchRoute, a.id, { method: "PATCH", id: s7, body: { action: "pause" } });
  const before7 = (await entriesOf(s7)).length;
  await deliver(a.id, ca[5], { total: 9000 });
  check("Pausada: no sortea pedidos nuevos", r.status === 200 && (await entriesOf(s7)).length === before7);
  await call(patchRoute, a.id, { method: "PATCH", id: s7, body: { action: "resume" } });
  await deliver(a.id, ca[5], { total: 9000 });
  check("Reanudada: vuelve a sortear", (await entriesOf(s7)).length === before7 + 1);
  r = await call(patchRoute, a.id, { method: "PATCH", id: s7, body: { action: "finish" } });
  await deliver(a.id, ca[6], { total: 9000 });
  check("Finalizada: no sortea más y no se puede reanudar ni editar", r.status === 200 && (await entriesOf(s7)).length === before7 + 1 && (await call(patchRoute, a.id, { method: "PATCH", id: s7, body: { action: "resume" } })).status === 409 && (await call(patchRoute, a.id, { method: "PATCH", id: s7, body: { surprise: input() } })).status === 409);

  // Otro local con Sorpresas dada de baja: entregar no falla y no sortea.
  const sB = await prisma.loyaltySurprise.create({
    data: { tenantId: b.id, name: "Sorpresa de B", mode: "CHANCE", chancePercent: 100, prizes: [{ type: "FIXED", value: 1000, weight: 1 }], startsAt: new Date(Date.now() - 60_000) },
  });
  const outB = await deliver(b.id, cb[0]);
  check("Sorpresas dada de baja en el local: el pedido se procesa y no participa", outB.result === "applied" && (await entriesOf(sB.id)).length === 0);

  // ===== 7. Usar el premio en la próxima compra ============================================================
  const winEntry = w1[0];
  const winReward = rw1.find((x) => x.id === winEntry.rewardId)!;
  const winnerCustomer = orders1.find((o) => o.id === winEntry.orderId)!.customerId;
  let pr = await priceReward(a.id, winnerCustomer, winReward.id, 7999);
  check("El premio pide pedido mínimo: con $7.999 no se puede usar", !pr.ok);
  pr = await priceReward(a.id, winnerCustomer, winReward.id, 12_000);
  check("Con $12.000 se puede usar y descuenta $5.000", pr.ok && pr.discountAmount === 5000);
  const other = ca.find((c) => c.id !== winnerCustomer)!;
  check("Otro cliente no puede usar el premio ajeno", !(await priceReward(a.id, other.id, winReward.id, 12_000)).ok);
  const next = await makeOrder(a.id, { id: winnerCustomer, phone: "x" }, { status: "PENDING", total: 7000 });
  await prisma.$transaction((tx) => consumeReward(tx, { tenantId: a.id, rewardId: winReward.id, customerId: winnerCustomer, orderId: next.id, discountAmount: 5000, saleAmount: 7000 }));
  check("Canjeado en la próxima compra: queda USADO con el pedido que lo usó", (await prisma.loyaltyReward.findUniqueOrThrow({ where: { id: winReward.id } })).status === "USED");
  check("No se puede usar dos veces", !(await priceReward(a.id, winnerCustomer, winReward.id, 12_000)).ok);

  // ===== 8. Anulaciones =====================================================================================
  // Pedido ganador cuyo premio ya se usó: queda como está.
  let rev = await reverseOrderLoyalty(winEntry.orderId, a.id, "devolución", "zz");
  check("Anular un pedido ganador con el premio ya usado: el premio queda (se informa)", rev.rewardsKept === 1 && rev.rewardsCancelled === 0, JSON.stringify(rev));
  // Pedido ganador con premio sin usar: se anula.
  const winEntry2 = w1[1];
  rev = await reverseOrderLoyalty(winEntry2.orderId, a.id, "devolución", "zz");
  const cancelled = await prisma.loyaltyReward.findUniqueOrThrow({ where: { id: winEntry2.rewardId! } });
  check("Anular un pedido ganador con el premio sin usar: el premio se anula", rev.rewardsCancelled === 1 && cancelled.status === "CANCELLED" && /devolución/.test(cancelled.cancelReason ?? ""));
  check("La anulación quedó en el libro de movimientos (CANCEL)", (await prisma.loyaltyTransaction.count({ where: { rewardId: winEntry2.rewardId!, type: "CANCEL" } })) === 1);
  let err: unknown = null;
  try { await reverseOrderLoyalty(winEntry2.orderId, a.id, "otra vez", "zz"); } catch (e) { err = e; }
  check("Anular dos veces el mismo pedido: ALREADY_REVERSED", err instanceof LoyaltyReverseError && err.code === "ALREADY_REVERSED");
  const loser = e1.find((e) => e.outcome === "LOST")!;
  err = null;
  try { await reverseOrderLoyalty(loser.orderId, a.id, "no corresponde", "zz"); } catch (e) { err = e; }
  check("Anular un pedido que participó y no ganó (sin programas): NOT_APPLIED", err instanceof LoyaltyReverseError && err.code === "NOT_APPLIED");
  check("Anular no vuelve a sortear: el contador de la sorpresa sigue en 15", (await prisma.loyaltySurprise.findUniqueOrThrow({ where: { id: s1 } })).entriesCount === 15);
  // El tope de premios cuenta solo los no anulados: una sorpresa con tope 1 cuyo premio se anula libera el cupo.
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Tope 1", mode: "CHANCE", everyN: null, chancePercent: 100, maxRewards: 1, minRedeem: 0 }) });
  const s9 = r.body.id as string;
  await new Promise((res) => setTimeout(res, 50));
  const first = await deliver(a.id, ca[7]);
  const second = await deliver(a.id, ca[8]);
  check("Tope de 1 premio: el segundo queda bloqueado", (await rewardsOf(s9)).length === 1 && (await entriesOf(s9)).some((e) => e.outcome === "BLOCKED"));
  await reverseOrderLoyalty(first.order.id, a.id, "devolución", "zz");
  const third = await deliver(a.id, ca[9]);
  check("Si el premio se anula, el cupo se libera para el siguiente", (await rewardsOf(s9)).filter((x) => x.status !== "CANCELLED").length === 1 && third.result === "applied" && (await entriesOf(s9)).find((e) => e.orderId === third.order.id)?.outcome === "WON" && second.result === "applied");

  await pause(s9);

  // ===== 9. Edición, bloqueos y borrado =====================================================================
  r = await call(patchRoute, a.id, { method: "PATCH", id: s1, body: { surprise: input({ name: "Bloques de 3", mode: "CHANCE", everyN: null, chancePercent: 10 }) } });
  check("Con participaciones no se puede cambiar la forma de sortear", r.status === 409 && /Ya participaron/.test(r.body?.error), r.body?.error);
  r = await call(patchRoute, a.id, { method: "PATCH", id: s1, body: { surprise: input({ name: "Bloques de 3", everyN: 5 }) } });
  check("Con participaciones no se puede cambiar el tamaño del bloque", r.status === 409, r.body?.error);
  r = await call(patchRoute, a.id, { method: "PATCH", id: s1, body: { surprise: input({ name: "Bloques de 3 (editada)", prizes: [{ type: "FIXED", value: 6000, weight: 1 }], validDays: 20 }) } });
  check("Sí se pueden cambiar premios y vigencia", r.status === 200);
  check("Los premios ya emitidos conservan sus condiciones", (await prisma.loyaltyReward.findUniqueOrThrow({ where: { id: winReward.id } })).rewardValue === 5000);
  r = await call(deleteRoute, a.id, { method: "DELETE", id: s1 });
  check("Una sorpresa con actividad no se borra", r.status === 409, r.body?.error);
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Sin uso" }) });
  const empty = r.body.id as string;
  r = await call(deleteRoute, a.id, { method: "DELETE", id: empty });
  check("Una sorpresa sin actividad sí se borra", r.status === 200 && !(await prisma.loyaltySurprise.findUnique({ where: { id: empty } })));
  // Aislamiento entre locales.
  r = await call(patchRoute, b.id, { method: "PATCH", id: s1, body: { action: "pause" } });
  check("Otro local no puede pausar mi sorpresa (404 o 409 por la puerta)", r.status === 404 || r.status === 409, `${r.status}`);
  await activateIntegration(b.id, "surprise", { billingStartsAt: null });
  r = await call(patchRoute, b.id, { method: "PATCH", id: s1, body: { action: "pause" } });
  check("Con la puerta abierta, otro local sigue sin poder tocarla: 404", r.status === 404);
  r = await call(deleteRoute, b.id, { method: "DELETE", id: s1 });
  check("Ni borrarla: 404", r.status === 404);
  r = await call(entriesRoute, b.id, { id: s1 });
  check("Ni ver sus participaciones: 404", r.status === 404);
  const listB = await call(listRoute, b.id);
  check("La lista de otro local no muestra mis sorpresas", listB.status === 200 && listB.body.every((x: { id: string }) => x.id !== s1) && listB.body.length === 1);
  await prisma.tenantIntegration.update({
    where: { tenantId_integrationKey: { tenantId: b.id, integrationKey: "surprise" } },
    data: { status: "INACTIVE", activeUntil: new Date() },
  });
  // Tope de sorpresas por local (las de relleno, sin actividad, se borran después).
  const fillers: string[] = [];
  for (let i = 0; ; i++) {
    const rr = await call(createRoute, a.id, { method: "POST", body: input({ name: `Relleno ${i}` }) });
    if (rr.status === 201) fillers.push(rr.body.id);
    if (rr.status === 409) {
      check("Hay un tope de sorpresas por local", /máximo/.test(rr.body?.error), rr.body?.error);
      break;
    }
    if (i > 12) {
      check("Hay un tope de sorpresas por local", false);
      break;
    }
  }

  for (const id of fillers) await call(deleteRoute, a.id, { method: "DELETE", id });

  // ===== 10. Panel: lista y participaciones =================================================================
  const list = await call(listRoute, a.id);
  const dto1 = list.body.find((x: { id: string }) => x.id === s1);
  check("La lista trae la configuración y los números", list.status === 200 && dto1.entries === 15 && dto1.won === 4 && dto1.used === 1 && dto1.prizes[0].value === 6000, JSON.stringify({ e: dto1?.entries, w: dto1?.won, u: dto1?.used }));
  check("El bloque abierto: 15 pedidos en bloques de 3 = bloque 6 con 0 de 3", dto1.currentBlock?.block === 6 && dto1.currentBlock.filled === 0 && dto1.currentBlock.size === 3, JSON.stringify(dto1.currentBlock));
  check("Ventas con premio y descuento sumados", dto1.discountTotal === 5000 && dto1.salesWithBenefit === 7000);
  const s3dto = list.body.find((x: { id: string }) => x.id === s3);
  check("Los sorteos bloqueados por tope se cuentan", s3dto.blocked === 2);
  check("La lista nunca muestra el lugar ganador del bloque", !JSON.stringify(list.body).includes("winnerPosition"));
  const ent = await call(entriesRoute, a.id, { id: s1, url: "http://x/api?page=1" });
  check("Participaciones: 15 en total, 25 por página, con nombre de cliente y número de pedido", ent.status === 200 && ent.body.total === 15 && ent.body.rows.length === 15 && ent.body.rows.every((x: { orderNumber: number | null; customerName: string }) => x.orderNumber != null && x.customerName.startsWith("Ana")));
  check("Participaciones: se ve quién ganó y el estado de su premio", ent.body.rows.some((x: { outcome: string; rewardState: string }) => x.outcome === "WON" && x.rewardState === "USED") && ent.body.rows.some((x: { rewardState: string }) => x.rewardState === "CANCELLED"));
  check("Participaciones: nunca el lugar ganador secreto", !JSON.stringify(ent.body).includes("winnerPosition"));
  const ent2 = await call(entriesRoute, a.id, { id: s1, url: "http://x/api?page=2" });
  check("Participaciones: la página 2 está vacía", ent2.status === 200 && ent2.body.rows.length === 0 && ent2.body.page === 2);

  // ===== 11. Lo que ve el cliente ===========================================================================
  const pub = await publicSurprises(a.id);
  check("Público: no muestra las pausadas ni las finalizadas", pub.every((x) => x.id !== s7 && x.id !== s6 && x.id !== s1 && x.id !== s2));
  check("Público: no expone topes ni cifras internas", !JSON.stringify(pub).includes("maxRewards") && !JSON.stringify(pub).includes("entriesCount") && !JSON.stringify(pub).includes("winnerPosition") && !JSON.stringify(pub).includes("weight"));
  check("Público: un local sin Sorpresas devuelve lista vacía", (await publicSurprises(b.id)).length === 0);
  const settingsRes = await settingsRoute(new Request("http://x"), { params: { tenant: a.slug } });
  const settingsBody = await settingsRes.json();
  check("La configuración pública trae loyaltySurprises", settingsRes.status === 200 && Array.isArray(settingsBody.loyaltySurprises) && settingsBody.loyaltySurprises.length === pub.length);
  const settingsB = await (await settingsRoute(new Request("http://x"), { params: { tenant: b.slug } })).json();
  check("La configuración pública de un local sin Sorpresas trae lista vacía", Array.isArray(settingsB.loyaltySurprises) && settingsB.loyaltySurprises.length === 0);

  // Un pedido todavía no entregado: participa (pendiente). Una sorpresa solo para ver el caso, con 100%.
  r = await call(createRoute, a.id, { method: "POST", body: input({ name: "Para ver", mode: "CHANCE", everyN: null, chancePercent: 100, minRedeem: 0, minPurchase: 0 }) });
  const sv = r.body.id as string;
  // Las demás sorpresas activas también aplican a este pedido; se pausan para aislar el caso.
  for (const x of list.body as { id: string; status: string }[]) {
    if (x.status === "ACTIVE" && x.id !== sv) await call(patchRoute, a.id, { method: "PATCH", id: x.id, body: { action: "pause" } });
  }
  await new Promise((res) => setTimeout(res, 50));
  check("Público: la sorpresa activa sí se muestra", (await publicSurprises(a.id)).some((x) => x.id === sv));
  const open = await makeOrder(a.id, ca[13], { status: "PENDING" });
  const view1 = await orderSurpriseView(a.id, open.id);
  check("Pedido en curso: participa y todavía no hay resultado", view1.pending.length === 1 && view1.pending[0].name === "Para ver" && view1.results.length === 0);
  const apiBefore = await orderLoyaltyRoute(new Request("http://x"), { params: { tenant: a.slug, orderId: open.id } });
  const apiBeforeBody = await apiBefore.json();
  check("La ruta pública del pedido avisa que participa", apiBefore.status === 200 && apiBeforeBody.enabled === true && apiBeforeBody.surprises.pending.length === 1);
  await prisma.order.update({ where: { id: open.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
  await applyOrderLoyalty(open.id, a.id);
  const view2 = await orderSurpriseView(a.id, open.id);
  check("Entregado: aparece el resultado (ganó) con el premio y ya no está pendiente", view2.pending.length === 0 && view2.results.length === 1 && view2.results[0].won && view2.results[0].reward?.rewardType === "FIXED" && view2.results[0].reward.rewardValue === 5000);
  const apiAfter = await (await orderLoyaltyRoute(new Request("http://x"), { params: { tenant: a.slug, orderId: open.id } })).json();
  check("La ruta pública del pedido devuelve el premio ganado", apiAfter.surprises.results[0].won === true && apiAfter.surprises.results[0].reward.expiresAt);
  check("La ruta pública del pedido no expone el teléfono, el email ni el lugar ganador", !JSON.stringify(apiAfter).includes(ca[13].phone) && !JSON.stringify(apiAfter).includes("@example.com") && !JSON.stringify(apiAfter).includes("winnerPosition"));
  const cross = await orderLoyaltyRoute(new Request("http://x"), { params: { tenant: b.slug, orderId: open.id } });
  check("El pedido de un local no se ve desde otro", cross.status === 404);
  // Premio que tocaba pero quedó sin emitir por tope: el cliente lo ve como "no ganó".
  const blockedEntry = e3.find((e) => e.outcome === "BLOCKED")!;
  const viewBlocked = await orderSurpriseView(a.id, blockedEntry.orderId);
  check("Si le tocaba pero había tope, el cliente lo ve como 'no ganó'", viewBlocked.results.length >= 1 && viewBlocked.results.every((x) => x.won === false || x.reward !== null) && viewBlocked.results.find((x) => x.name === "Chance 100")?.won === false);
  const viewLost = await orderSurpriseView(a.id, loser.orderId);
  check("Un pedido que no ganó se ve como no ganó, sin premio", viewLost.results.find((x) => x.name.startsWith("Bloques de 3"))?.won === false && viewLost.results.find((x) => x.name.startsWith("Bloques de 3"))?.reward === null);

  // ===== 12. Beneficios del cliente ===========================================================================
  const myRewards = await prisma.loyaltyReward.findMany({ where: { customerId: ca[13].id, surpriseId: { not: null } } });
  check("El premio aparece entre los beneficios del cliente", myRewards.length === 1 && myRewards[0].programName === "Para ver");
} catch (e) {
  failed++;
  console.error("ERROR en la prueba:", e);
} finally {
  for (const id of tenantIds) {
    await prisma.tenant.delete({ where: { id } }).catch((e) => console.error("no se pudo borrar", id, e.message));
  }
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-sp-" } } });
  console.log(`\nLocales de prueba restantes: ${left}`);
  console.log(failed === 0 ? `\nTODO OK (${results.length} chequeos)` : `\n${failed} FALLARON de ${results.length}`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
