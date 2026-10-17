import {
  exclusionReason,
  matchSegment,
  resolveAudience,
  spendTopThreshold,
  type CustomerFacts,
  type OrderFact,
} from "../src/lib/marketing-segments-engine";
import { PRESETS, type SegmentFilter } from "../src/lib/marketing-segments-shared";
import { parseStoredFilter, segmentFilterSchema, validationMessage } from "../src/lib/marketing-segments";

// Etapa 3 de Blend Marketing: el motor de audiencias con datos INVENTADOS (no toca la base).
// Se corre con: npx tsx --env-file=.env scripts/verify-marketing-etapa3-motor.mts

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 17, 15, 0, 0);
const ago = (days: number) => NOW - days * DAY;

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const same = (got: string[], want: string[]) => JSON.stringify([...got].sort()) === JSON.stringify([...want].sort());
const ids = (cs: CustomerFacts[]) => cs.map((c) => c.id);

function order(daysAgo: number, total: number, extra: Partial<OrderFact> = {}): OrderFact {
  return { at: ago(daysAgo), total, orderType: "PICKUP", productIds: [], categoryIds: [], usedCoupon: false, ...extra };
}
function customer(id: string, orders: OrderFact[], extra: Partial<CustomerFacts> = {}): CustomerFacts {
  return { id, firstName: id, lastName: "", email: `${id}@example.com`, phone: "5491100000001", orders, consent: {}, ...extra };
}

const A = customer("A", [order(2, 10000), order(10, 10000), order(20, 10000)], { consent: { EMAIL: "GRANTED", WHATSAPP: "GRANTED" } });
const B = customer("B", [order(45, 5000)], { consent: { EMAIL: "GRANTED" } });
const C = customer("C", [order(5, 8000)], { consent: { EMAIL: "REVOKED" } });
const D = customer("D", [order(100, 6000), order(50, 6000)], {});
const E = customer("E", [], { email: "foo", consent: { EMAIL: "GRANTED" } }); // nunca completó un pedido, email inválido
const F = customer("F", [order(10, 40000, { orderType: "DELIVERY", usedCoupon: true, productIds: ["p1"], categoryIds: ["c1"] })], {
  email: "",
  consent: { EMAIL: "GRANTED" },
});
const G = customer("G", [order(30, 7000)], { consent: { WHATSAPP: "GRANTED" }, phone: "123" }); // justo 30 días
const ALL = [A, B, C, D, E, F, G];

const run = (f: SegmentFilter) => ids(matchSegment(ALL, f, NOW));
const all = (...conditions: SegmentFilter["conditions"]): SegmentFilter => ({ match: "all", conditions });
const preset = (key: string) => PRESETS.find((p) => p.key === key)!.filter;

// --- Recencia ----------------------------------------------------------------------------------
check("inactivos 30 días: B y D (G cumple justo 30 días: NO es 'más de 30')", same(run(preset("inactive-30")), ["B", "D"]), run(preset("inactive-30")).join(","));
check("'pidió en los últimos 30': incluye el borde exacto de 30 días (G)", same(run(all({ type: "lastOrder", when: "withinLast", days: 30 })), ["A", "C", "F", "G"]));
check("sin pedidos completados nunca entra en recencia (E)", !run(all({ type: "lastOrder", when: "olderThan", days: 1 })).includes("E"));

// --- Primera compra / frecuentes / alto valor ---------------------------------------------------
check("primera compra: un solo pedido y reciente (C, F, G; no B que es viejo)", same(run(preset("first-purchase")), ["C", "F", "G"]), run(preset("first-purchase")).join(","));
check("frecuentes: 3+ pedidos en 30 días (solo A)", same(run(preset("frequent")), ["A"]));
check("umbral del X% que más gastó (20% de 6 compradores = $30.000)", spendTopThreshold(ALL, 20) === 30000, String(spendTopThreshold(ALL, 20)));
check("alto valor 20%: F y A", same(run(all({ type: "spendTop", percent: 20 })), ["F", "A"]));
check("alto valor sin ningún comprador: no hay umbral y no entra nadie", matchSegment([E], all({ type: "spendTop", percent: 10 }), NOW).length === 0 && spendTopThreshold([E], 10) === null);

// --- Cantidades, gasto y ticket -------------------------------------------------------------------
check("pedidos = 0: solo quien nunca completó uno (E)", same(run(all({ type: "ordersCount", op: "eq", value: 0 })), ["E"]));
check("pedidos 'como mucho 1' en 30 días: todos menos A", same(run(all({ type: "ordersCount", op: "lte", value: 1, days: 30 })), ["B", "C", "D", "E", "F", "G"]));
check("gasto acumulado >= $30.000 (A y F)", same(run(all({ type: "totalSpent", op: "gte", value: 30000 })), ["A", "F"]));
check("gasto en los últimos 30 días >= $20.000 (A, F)", same(run(all({ type: "totalSpent", op: "gte", value: 20000, days: 30 })), ["A", "F"]));
check("ticket promedio >= $10.000 (A y F; E no tiene ticket)", same(run(all({ type: "avgTicket", op: "gte", value: 10000 })), ["A", "F"]));
check("ticket promedio <= $100.000 no incluye a quien no compró (E)", !run(all({ type: "avgTicket", op: "lte", value: 100000 })).includes("E"));

// --- Productos, categorías, canal y cupones --------------------------------------------------------
check("compró el producto p1 (F)", same(run(all({ type: "boughtProduct", bought: true, productIds: ["p1"] })), ["F"]));
check("nunca compró la categoría c1: todos menos F (incluye a E)", same(run(all({ type: "boughtCategory", bought: false, categoryIds: ["c1"] })), ["A", "B", "C", "D", "E", "G"]));
check("alguna vez pidió con envío (F)", same(run(all({ type: "orderType", orderType: "DELIVERY" })), ["F"]));
check("nunca usó un cupón: todos menos F", same(run(all({ type: "usedCoupon", used: false })), ["A", "B", "C", "D", "E", "G"]));

// --- Y / O ---------------------------------------------------------------------------------------------
const orFilter: SegmentFilter = { match: "any", conditions: [{ type: "lastOrder", when: "olderThan", days: 30 }, { type: "usedCoupon", used: true }] };
check("O: inactivos o con cupón (B, D, F)", same(run(orFilter), ["B", "D", "F"]));
check("Y: inactivos y con cupón (nadie)", run({ ...orFilter, match: "all" }).length === 0);
check("sin condiciones = todos los clientes", run({ match: "all", conditions: [] }).length === ALL.length);

// --- Elegibilidad por canal ------------------------------------------------------------------------------
const reason = (c: CustomerFacts, ch: "EMAIL" | "WHATSAPP") => exclusionReason(c, ch);
check("email: A y B elegibles", reason(A, "EMAIL") === null && reason(B, "EMAIL") === null);
check("email: baja = revoked (C)", reason(C, "EMAIL") === "revoked");
check("email: sin consentimiento (D)", reason(D, "EMAIL") === "no_consent");
check("email: consintió pero el email es inválido (E)", reason(E, "EMAIL") === "invalid_email");
check("email: consintió pero no tiene email (F)", reason(F, "EMAIL") === "no_email");
check("whatsapp: consintió pero el teléfono no sirve (G)", reason(G, "WHATSAPP") === "invalid_phone");
check("whatsapp: A elegible; el consentimiento de email no vale para whatsapp (B)", reason(A, "WHATSAPP") === null && reason(B, "WHATSAPP") === "no_consent");
check("una baja gana sobre el resto de los motivos", exclusionReason(customer("X", [], { email: "", consent: { EMAIL: "REVOKED" } }), "EMAIL") === "revoked");

const audience = resolveAudience(matchSegment(ALL, { match: "all", conditions: [] }, NOW), "EMAIL");
check("audiencia de email de TODOS los clientes: solo A y B (nadie sin consentimiento válido)", same(ids(audience.eligible), ["A", "B"]), ids(audience.eligible).join(","));
check("cada exclusión tiene su motivo", audience.excluded.length === 5 && audience.reasons.revoked === 1 && audience.reasons.no_consent === 2 && audience.reasons.invalid_email === 1 && audience.reasons.no_email === 1, JSON.stringify(audience.reasons));
const inactiveAudience = resolveAudience(matchSegment(ALL, preset("inactive-30"), NOW), "EMAIL");
check("inactivos por email: solo B (D no tiene consentimiento)", same(ids(inactiveAudience.eligible), ["B"]));

// --- Validación de los filtros que llegan del navegador -------------------------------------------------------
const ok = (v: unknown) => segmentFilterSchema.safeParse(v).success;
check("validación: acepta un filtro correcto", ok(preset("frequent")) && ok({ match: "any", conditions: [] }));
check("validación: rechaza un tipo desconocido", !ok(all({ type: "borrarTodo" } as never)));
check("validación: rechaza días en 0 o negativos o decimales", !ok(all({ type: "lastOrder", when: "olderThan", days: 0 })) && !ok(all({ type: "lastOrder", when: "olderThan", days: -3 })) && !ok(all({ type: "lastOrder", when: "olderThan", days: 1.5 })));
check("validación: rechaza porcentaje fuera de 1-50", !ok(all({ type: "spendTop", percent: 0 })) && !ok(all({ type: "spendTop", percent: 80 })));
check("validación: rechaza producto sin elegir", !ok(all({ type: "boughtProduct", bought: true, productIds: [] })));
check("validación: rechaza campos de más", !ok({ match: "all", conditions: [], extra: 1 }) && !ok(all({ type: "usedCoupon", used: true, x: 1 } as never)));
check("validación: máximo 12 condiciones", !ok(all(...Array.from({ length: 13 }, () => ({ type: "usedCoupon", used: true }) as const))) && ok(all(...Array.from({ length: 12 }, () => ({ type: "usedCoupon", used: true }) as const))));
const bad = segmentFilterSchema.safeParse(all({ type: "boughtProduct", bought: true, productIds: [] }));
check("validación: el mensaje de error está en castellano", !bad.success && /producto o una categoría/.test(validationMessage(bad.error)));
check("lo guardado que ya no se puede leer da null (no 'todos los clientes')", parseStoredFilter({ match: "all", conditions: [{ type: "viejo" }] }) === null && parseStoredFilter(null) === null);

console.log(results.join("\n"));
console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
process.exit(failed === 0 ? 0 : 1);
