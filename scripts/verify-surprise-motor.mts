import {
  arWeekday,
  drawWinnerPosition,
  isOrderEligible,
  isSelected,
  locateInBlock,
  pickPrize,
  rollChance,
  secureRng,
  type EligibilityConfig,
} from "../src/lib/loyalty-surprise-engine";
import { arToday, endOfArDay, parsePrizes, surpriseInputSchema } from "../src/lib/loyalty-surprise";
import {
  maxCostEstimate,
  prizeShares,
  surpriseEligibilityText,
  surpriseHeadline,
  surprisePrizesText,
} from "../src/lib/loyalty-surprise-shared";

// Sorpresas de Fidelización: reglas puras (sin base de datos). Se corre con:
//   npx tsx --env-file=.env scripts/verify-surprise-motor.mts

let failed = 0;
const results: string[] = [];
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

// Generador determinista para las pruebas (LCG).
function seeded(seed: number) {
  let x = seed;
  return (max: number) => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return Math.floor((x / 4294967296) * max);
  };
}

// ===== 1. Lugar en el bloque ================================================================
check("locateInBlock: el primero cae en el bloque 0, lugar 1", JSON.stringify(locateInBlock(0, 30)) === JSON.stringify({ block: 0, position: 1 }));
check("locateInBlock: el 30 cierra el bloque 0", JSON.stringify(locateInBlock(29, 30)) === JSON.stringify({ block: 0, position: 30 }));
check("locateInBlock: el 31 abre el bloque 1", JSON.stringify(locateInBlock(30, 30)) === JSON.stringify({ block: 1, position: 1 }));
check("locateInBlock: el 95 cae en el bloque 3, lugar 6", JSON.stringify(locateInBlock(95, 30)) === JSON.stringify({ block: 3, position: 6 }));
{
  // 1000 pedidos seguidos: cada lugar aparece el mismo número de veces y los bloques van de a N.
  const n = 7;
  const seen = new Map<string, number>();
  let ok = true;
  for (let i = 0; i < 700; i++) {
    const l = locateInBlock(i, n);
    seen.set(`${l.block}-${l.position}`, (seen.get(`${l.block}-${l.position}`) ?? 0) + 1);
    if (l.position < 1 || l.position > n) ok = false;
  }
  check("locateInBlock: 700 pedidos = 100 bloques completos sin repetir lugar", ok && seen.size === 700 && [...seen.values()].every((v) => v === 1));
}

// ===== 2. Sorteo del lugar ganador y exactamente un ganador por bloque ======================
{
  const n = 30;
  let ok = true;
  for (let b = 0; b < 500; b++) {
    const w = drawWinnerPosition(n, secureRng);
    if (w < 1 || w > n) ok = false;
    let winners = 0;
    for (let i = 0; i < n; i++) {
      if (isSelected("EVERY_N", { position: locateInBlock(b * n + i, n).position, winnerPosition: w })) winners++;
    }
    if (winners !== 1) ok = false;
  }
  check("Por bloques: en 500 bloques de 30, siempre exactamente 1 ganador", ok);
}
{
  // Parejo: sobre 60.000 bloques de 6, cada lugar sale cerca de 10.000 veces.
  const n = 6;
  const counts = new Array(n).fill(0);
  for (let i = 0; i < 60_000; i++) counts[drawWinnerPosition(n, secureRng) - 1]++;
  const worst = Math.max(...counts.map((c) => Math.abs(c - 10_000)));
  check("El lugar ganador es parejo entre 1 y N (60.000 sorteos)", worst < 400, `peor desvío ${worst}`);
}
check("drawWinnerPosition con un rng que da 0 y max-1 llega a los extremos", drawWinnerPosition(30, () => 0) === 1 && drawWinnerPosition(30, () => 29) === 30);

// ===== 3. Probabilidad ======================================================================
check("rollChance 100% siempre gana", Array.from({ length: 1000 }, () => rollChance(100)).every(Boolean));
{
  // Para 0,001% el umbral es 1 en 100.000: con el rng fijo en 0 gana, en 1 pierde.
  check("rollChance 0,001%: umbral exacto", rollChance(0.001, () => 0) === true && rollChance(0.001, () => 1) === false);
  let wins = 0;
  const trials = 200_000;
  for (let i = 0; i < trials; i++) if (rollChance(10)) wins++;
  const pct = (wins / trials) * 100;
  check("rollChance 10%: sobre 200.000 tiradas sale cerca del 10%", Math.abs(pct - 10) < 0.5, `${pct.toFixed(2)}%`);
  let wins2 = 0;
  for (let i = 0; i < trials; i++) if (rollChance(0.5)) wins2++;
  const pct2 = (wins2 / trials) * 100;
  check("rollChance 0,5%: sobre 200.000 tiradas sale cerca del 0,5%", Math.abs(pct2 - 0.5) < 0.1, `${pct2.toFixed(3)}%`);
}
check("isSelected por probabilidad sin chance no gana nunca", isSelected("CHANCE", { chancePercent: null }) === false && isSelected("CHANCE", { chancePercent: 0 }) === false);
check("isSelected por bloques sin lugar no gana", isSelected("EVERY_N", { winnerPosition: 3 }) === false);

// ===== 4. Premio al azar según el peso ========================================================
{
  const prizes = [
    { id: "a", weight: 1 },
    { id: "b", weight: 3 },
    { id: "c", weight: 6 },
  ];
  const counts: Record<string, number> = { a: 0, b: 0, c: 0 };
  const rng = seeded(7);
  for (let i = 0; i < 100_000; i++) counts[pickPrize(prizes, rng).id]++;
  check("pickPrize respeta los pesos 1:3:6 (100.000 sorteos)", Math.abs(counts.a - 10_000) < 600 && Math.abs(counts.b - 30_000) < 800 && Math.abs(counts.c - 60_000) < 900, JSON.stringify(counts));
  check("pickPrize con un solo premio siempre da ese", pickPrize([{ id: "x", weight: 5 }], secureRng).id === "x");
  check("pickPrize en los extremos del rng", pickPrize(prizes, () => 0).id === "a" && pickPrize(prizes, () => 9).id === "c");
}

// ===== 5. Quién participa =====================================================================
const base: EligibilityConfig = {
  startsAt: new Date("2026-10-01T03:00:00Z"),
  endsAt: null,
  minPurchase: 0,
  orderTypes: [],
  orderDays: [],
};
// Miércoles 2026-10-21 12:00 en Argentina.
const wed = new Date("2026-10-21T15:00:00Z");
const order = { customerId: "c1", amount: 20_000, orderType: "PICKUP", createdAt: wed };
check("arWeekday: el miércoles 21/10 a las 12:00 AR es 3", arWeekday(wed) === 3);
check("arWeekday: el domingo 25/10 a las 00:30 AR sigue siendo domingo (UTC ya es 03:30)", arWeekday(new Date("2026-10-25T03:30:00Z")) === 0);
check("arWeekday: el sábado 24/10 a las 23:30 AR sigue siendo sábado (UTC ya es domingo)", arWeekday(new Date("2026-10-25T02:30:00Z")) === 6);
check("Elegible: pedido común sin restricciones", isOrderEligible(base, order).ok);
check("No elegible: sin cliente", !isOrderEligible(base, { ...order, customerId: null }).ok);
check("No elegible: pedido hecho antes de crear la sorpresa", !isOrderEligible(base, { ...order, createdAt: new Date("2026-09-30T12:00:00Z") }).ok);
check("Elegible: pedido hecho justo cuando empieza", isOrderEligible(base, { ...order, createdAt: base.startsAt }).ok);
{
  const ends = new Date("2026-10-21T23:59:59.999-03:00");
  const cfg = { ...base, endsAt: ends };
  check("Elegible: pedido hecho el último día", isOrderEligible(cfg, { ...order, createdAt: new Date("2026-10-21T23:30:00-03:00") }).ok);
  check("No elegible: pedido hecho después del fin", !isOrderEligible(cfg, { ...order, createdAt: new Date("2026-10-22T00:00:00-03:00") }).ok);
}
check("Compra mínima: justo en el mínimo participa", isOrderEligible({ ...base, minPurchase: 20_000 }, order).ok);
check("Compra mínima: un peso menos no participa", !isOrderEligible({ ...base, minPurchase: 20_000 }, { ...order, amount: 19_999 }).ok);
check("Monto 0 nunca participa", !isOrderEligible(base, { ...order, amount: 0 }).ok);
check("Canal: solo retiro deja pasar retiro y frena envío", isOrderEligible({ ...base, orderTypes: ["PICKUP"] }, order).ok && !isOrderEligible({ ...base, orderTypes: ["PICKUP"] }, { ...order, orderType: "DELIVERY" }).ok);
check("Canal: vacío = los dos", isOrderEligible(base, { ...order, orderType: "DELIVERY" }).ok);
check("Días: pedido del miércoles con días [1,3]", isOrderEligible({ ...base, orderDays: [1, 3] }, order).ok);
check("Días: pedido del miércoles con días [5,6] no participa", !isOrderEligible({ ...base, orderDays: [5, 6] }, order).ok);
check("Días: el día se mide por cuándo hizo el pedido el cliente, en hora de Argentina", !isOrderEligible({ ...base, orderDays: [0] }, { ...order, createdAt: new Date("2026-10-24T23:50:00-03:00") }).ok && isOrderEligible({ ...base, orderDays: [6] }, { ...order, createdAt: new Date("2026-10-24T23:50:00-03:00") }).ok);

// ===== 6. Fechas =====================================================================================
check("endOfArDay: fin del día en Argentina", endOfArDay("2026-10-31")?.toISOString() === "2026-11-01T02:59:59.999Z");
check("endOfArDay: rechaza 31 de febrero y fechas mal escritas", endOfArDay("2026-02-31") === null && endOfArDay("hola") === null && endOfArDay("2026-13-01") === null);
check("arToday: a las 00:30 AR todavía es el día anterior en UTC pero hoy en Argentina", arToday(new Date("2026-10-22T03:30:00Z")) === "2026-10-22" && arToday(new Date("2026-10-22T02:30:00Z")) === "2026-10-21");

// ===== 7. Lo que carga el local =====================================================================
const valid = {
  name: "Sorpresa de octubre",
  mode: "EVERY_N" as const,
  everyN: 30,
  chancePercent: null,
  minPurchase: 20_000,
  orderTypes: [],
  orderDays: [],
  prizes: [{ type: "FIXED" as const, value: 5000, weight: 1 }],
  minRedeem: 20_000,
  validDays: 15,
  enabledDays: [],
  maxRewards: 10,
  maxPerCustomer: 1,
  terms: null,
  endsOn: null,
};
const errOf = (patch: object) => {
  const r = surpriseInputSchema.safeParse({ ...valid, ...patch });
  return r.success ? null : r.error.issues[0]?.message ?? "?";
};
check("Schema: una sorpresa válida pasa", surpriseInputSchema.safeParse(valid).success);
check("Schema: nombre vacío", errOf({ name: "  " }) !== null);
check("Schema: por bloques sin tamaño", errOf({ everyN: null }) !== null);
check("Schema: bloque de 1 (todos ganarían)", errOf({ everyN: 1 }) !== null);
check("Schema: bloque de 2 sí", errOf({ everyN: 2 }) === null);
check("Schema: bloque decimal", errOf({ everyN: 2.5 }) !== null);
check("Schema: por probabilidad sin chance", errOf({ mode: "CHANCE", everyN: null, chancePercent: null }) !== null);
check("Schema: chance de 0%", errOf({ mode: "CHANCE", everyN: null, chancePercent: 0 }) !== null);
check("Schema: chance de 101%", errOf({ mode: "CHANCE", everyN: null, chancePercent: 101 }) !== null);
check("Schema: chance de 0,5% sí", errOf({ mode: "CHANCE", everyN: null, chancePercent: 0.5 }) === null);
check("Schema: sin premios", errOf({ prizes: [] }) !== null);
check("Schema: más de 8 premios", errOf({ prizes: Array.from({ length: 9 }, () => ({ type: "FIXED", value: 100, weight: 1 })) }) !== null);
check("Schema: premio de 150%", errOf({ prizes: [{ type: "PERCENT", value: 150, weight: 1 }] }) !== null);
check("Schema: premio en 0", errOf({ prizes: [{ type: "FIXED", value: 0, weight: 1 }] }) !== null);
check("Schema: peso 0", errOf({ prizes: [{ type: "FIXED", value: 100, weight: 0 }] }) !== null);
check("Schema: vigencia de 0 días y de 366", errOf({ validDays: 0 }) !== null && errOf({ validDays: 366 }) !== null);
check("Schema: tope de 0 premios", errOf({ maxRewards: 0 }) !== null);
check("Schema: monto negativo", errOf({ minPurchase: -1 }) !== null);
check("Schema: día de la semana 7", errOf({ orderDays: [7] }) !== null);
check("Schema: canal inventado", errOf({ orderTypes: ["DRONE"] }) !== null);
check("Schema: fecha de fin mal escrita", errOf({ endsOn: "31/10/2026" }) !== null);
check("Schema: bases de más de 800 letras", errOf({ terms: "x".repeat(801) }) !== null);
check("parsePrizes descarta lo ilegible", parsePrizes([{ type: "FIXED", value: 10, weight: 2 }, { type: "X", value: 1, weight: 1 }, null, 5, { type: "PERCENT", value: -3, weight: 1 }] as never).length === 1 && parsePrizes("hola" as never).length === 0);

// ===== 8. Textos y cuentas del panel =================================================================
check("Titular por bloques", surpriseHeadline({ mode: "EVERY_N", everyN: 30, chancePercent: null }) === "Entre cada 30 pedidos, uno gana un premio sorpresa.");
check("Titular por probabilidad", surpriseHeadline({ mode: "CHANCE", everyN: null, chancePercent: 2.5 }) === "Cada pedido tiene un 2,5% de chances de ganar un premio sorpresa.");
check("Quiénes participan, en coins para el cliente", surpriseEligibilityText({ mode: "EVERY_N", everyN: 30, chancePercent: null, minPurchase: 20_000, orderTypes: ["PICKUP"], orderDays: [], prizes: [] }, true) === "Participan los pedidos de 200 coins o más · Solo retiro", surpriseEligibilityText({ mode: "EVERY_N", everyN: 30, chancePercent: null, minPurchase: 20_000, orderTypes: ["PICKUP"], orderDays: [], prizes: [] }, true));
check("Premios posibles en coins y porcentajes", surprisePrizesText([{ type: "FIXED", value: 8000 }, { type: "PERCENT", value: 20 }], true) === "Premios posibles: 80 coins, 20% OFF.", surprisePrizesText([{ type: "FIXED", value: 8000 }, { type: "PERCENT", value: 20 }], true));
check("prizeShares suma 100", Math.abs(prizeShares([{ weight: 1 }, { weight: 3 }, { weight: 6 }]).reduce((a, b) => a + b, 0) - 100) < 1e-9 && prizeShares([{ weight: 1 }, { weight: 3 }])[1] === 75);
check("Costo máximo: 10 premios de hasta $5.000 = $50.000", maxCostEstimate({ maxRewards: 10, prizes: [{ type: "FIXED", value: 3000, weight: 1 }, { type: "FIXED", value: 5000, weight: 1 }] }) === 50_000);
check("Costo máximo: null con porcentajes o sin tope", maxCostEstimate({ maxRewards: 10, prizes: [{ type: "PERCENT", value: 10, weight: 1 }] }) === null && maxCostEstimate({ maxRewards: null, prizes: [{ type: "FIXED", value: 3000, weight: 1 }] }) === null);

console.log(results.join("\n"));
console.log(failed === 0 ? `\nTODO OK (${results.length} chequeos)` : `\n${failed} FALLARON de ${results.length}`);
process.exit(failed === 0 ? 0 : 1);
