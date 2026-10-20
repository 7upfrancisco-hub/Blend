import {
  EDITABLE_STATUSES,
  STARTER_TEMPLATES,
  canTransition,
  describeOffer,
  isChannelConnected,
  renderTemplate,
  sampleValues,
  usedVariables,
  validateContent,
  validateTemplate,
  type CampaignStatus,
  type ContentInput,
} from "../src/lib/marketing-campaigns-shared";
import { composeAudience, type CustomerFacts, type OrderFact } from "../src/lib/marketing-segments-engine";
import type { SegmentFilter } from "../src/lib/marketing-segments-shared";

// Etapa 4 de Blend Marketing: reglas de contenido, variables, oferta, estados y composición de
// audiencias, con datos INVENTADOS (no toca la base). Se corre con:
//   npx tsx --env-file=.env scripts/verify-marketing-etapa4-motor.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}

// Una campaña completa y correcta, que cada prueba rompe en un solo punto.
const good: ContentInput = {
  channel: "EMAIL",
  subject: "Te extrañamos, {nombre}",
  body: "Hola {nombre}, usá {cupon} para tener {descuento} hasta el {vence}. Pedí: {enlace}",
  offerType: "PERCENT",
  offerValue: 15,
  offerMinPurchase: null,
  offerValidDays: 7,
  budgetCap: null,
};
const issues = (c: ContentInput) => validateContent(c);
const errors = (c: ContentInput) => issues(c).filter((i) => i.level === "error").map((i) => i.message);
const warnings = (c: ContentInput) => issues(c).filter((i) => i.level === "warning").map((i) => i.message);

// --- Variables y reemplazo ---------------------------------------------------------------------------------
check("detecta las variables usadas, sin repetir", JSON.stringify(usedVariables("{nombre} y {nombre} en {local} {foo}").sort()) === JSON.stringify(["foo", "local", "nombre"]));
check("reemplaza las variables conocidas", renderTemplate("Hola {nombre} de {local}", { nombre: "Ana", local: "Zeta" }) === "Hola Ana de Zeta");
check("deja tal cual una variable que no existe", renderTemplate("Hola {foo}", { nombre: "Ana" }) === "Hola {foo}");
check("deja tal cual una variable conocida sin valor", renderTemplate("Hola {nombre}", {}) === "Hola {nombre}");
check("las llaves sueltas y los textos raros no se tocan", renderTemplate("{ } {} {1} {nombre", { nombre: "Ana" }) === "{ } {} {1} {nombre");
check("el valor se inserta literal ($& y $1 no son comandos)", renderTemplate("{nombre}", { nombre: "$& $1 $$" }) === "$& $1 $$");
check("el HTML o los scripts quedan como texto plano, sin interpretarse", renderTemplate("Hola {nombre}", { nombre: "<script>alert(1)</script>" }) === "Hola <script>alert(1)</script>");
check("una variable dentro de un valor NO se vuelve a reemplazar", renderTemplate("{nombre}", { nombre: "{local}", local: "X" }) === "{local}");

// --- Validación del contenido ---------------------------------------------------------------------------------
check("una campaña completa no tiene errores ni avisos", errors(good).length === 0 && warnings(good).length === 0, errors(good).join(" | "));
check("mensaje vacío: error", errors({ ...good, body: "   " }).some((m) => /Escribí el mensaje/.test(m)));
check("email sin asunto: error", errors({ ...good, subject: "  " }).some((m) => /asunto/.test(m)));
check("whatsapp no pide asunto", errors({ ...good, channel: "WHATSAPP", subject: null }).length === 0);
check("variable inexistente: error que la nombra y lista las válidas", errors({ ...good, body: good.body + " {descuentazo}" }).some((m) => m.includes("{descuentazo}") && m.includes("{nombre}")));
check("variable inexistente también en el asunto", errors({ ...good, subject: "Hola {apodo}" }).some((m) => m.includes("{apodo}")));
check("usar {cupon} sin oferta: error", errors({ ...good, offerType: "NONE", offerValue: null, offerValidDays: null }).some((m) => /no tiene una oferta/.test(m)));
check("oferta sin {cupon} en el mensaje: aviso", warnings({ ...good, body: "Hola {nombre}, pedí: {enlace} {descuento} {vence}" }).some((m) => /no incluye \{cupon\}/.test(m)));
check("mensaje sin {enlace}: aviso", warnings({ ...good, body: "Hola {nombre}, usá {cupon}" }).some((m) => /\{enlace\}/.test(m)));
check("mensaje demasiado largo: error", errors({ ...good, body: "a".repeat(1001) + " {enlace}" }).some((m) => /demasiado largo/.test(m)));
check("sin oferta y sin variables de oferta: válido", errors({ ...good, body: "Hola {nombre}: {enlace}", offerType: "NONE", offerValue: null, offerValidDays: null }).length === 0);

// --- Validación de la oferta -------------------------------------------------------------------------------------
check("porcentaje 150: error", errors({ ...good, offerValue: 150 }).some((m) => /entre 1 y 100/.test(m)));
check("porcentaje con decimales: error", errors({ ...good, offerValue: 15.5 }).some((m) => /entero/.test(m)));
check("porcentaje 0: error", errors({ ...good, offerValue: 0 }).length > 0);
check("descuento fijo en cero: error", errors({ ...good, offerType: "FIXED", offerValue: 0 }).some((m) => /mayor a cero/.test(m)));
check("descuento fijo de $2.000: válido", errors({ ...good, offerType: "FIXED", offerValue: 2000 }).length === 0);
check("oferta sin valor: error", errors({ ...good, offerValue: null }).some((m) => /Falta el valor/.test(m)));
check("oferta sin días de vigencia: error", errors({ ...good, offerValidDays: null }).some((m) => /cuántos días/.test(m)));
check("vigencia de 91 días: error", errors({ ...good, offerValidDays: 91 }).some((m) => /entre 1 y 90/.test(m)));
check("compra mínima negativa: error", errors({ ...good, offerMinPurchase: -1 }).some((m) => /mínima/.test(m)));
check("presupuesto en cero: error", errors({ ...good, budgetCap: 0 }).some((m) => /presupuesto/.test(m)));
check("presupuesto sin oferta: aviso", warnings({ ...good, body: "Hola {nombre}: {enlace}", offerType: "NONE", offerValue: null, offerValidDays: null, budgetCap: 5000 }).some((m) => /presupuesto/.test(m)));
check("describir la oferta", describeOffer({ offerType: "PERCENT", offerValue: 15 }) === "15%" && describeOffer({ offerType: "FIXED", offerValue: 2000 }) === "$2.000" && describeOffer({ offerType: "NONE", offerValue: null }) === null);

// --- Vista previa con datos de ejemplo -----------------------------------------------------------------------------
const NOW = new Date(Date.UTC(2026, 9, 17, 15, 0, 0));
const ctx = { storeName: "Heladería Zeta", menuUrl: "https://blend.test/zeta/menu" };
const sample = sampleValues(ctx, good, NOW);
check("ejemplo: el nombre es de ejemplo y el local es el real", sample.nombre === "María" && sample.local === "Heladería Zeta");
check("ejemplo: el cupón es claramente de ejemplo", sample.cupon === "EJEMPLO-1234");
check("ejemplo: el descuento sale de la oferta", sample.descuento === "15%");
check("ejemplo: vence 7 días después (24 de octubre)", /24 de octubre/.test(sample.vence), sample.vence);
check("ejemplo: el enlace lleva el identificador de campaña (o 'ejemplo' si todavía no existe)", sample.enlace === "https://blend.test/zeta/menu?c=ejemplo" && sampleValues(ctx, good, NOW, "cmp123").enlace === "https://blend.test/zeta/menu?c=cmp123");
check("mensaje armado de punta a punta", renderTemplate(good.body, sample).startsWith("Hola María, usá EJEMPLO-1234 para tener 15% hasta el 24 de octubre."));

// --- Plantillas ---------------------------------------------------------------------------------------------------------
check("plantilla: {cupon} es válida sin oferta (la oferta la pone la campaña)", validateTemplate({ channel: "EMAIL", subject: "Hola {nombre}", body: "Usá {cupon}" }).length === 0);
check("plantilla: variable inexistente es error", validateTemplate({ channel: "EMAIL", subject: "Hola", body: "{x}" }).some((i) => /\{x\}/.test(i.message)));
check("plantilla de email sin asunto es error", validateTemplate({ channel: "EMAIL", subject: null, body: "hola" }).length > 0);
check("las 3 plantillas de partida son válidas", STARTER_TEMPLATES.every((t) => validateTemplate(t).length === 0), STARTER_TEMPLATES.map((t) => validateTemplate(t).map((i) => i.message)).flat().join(" | "));
check("las plantillas de partida con cupón funcionan con una oferta del 15%", STARTER_TEMPLATES.filter((t) => t.body.includes("{cupon}")).every((t) => errors({ ...good, subject: t.subject, body: t.body }).length === 0));

// --- Estados --------------------------------------------------------------------------------------------------------------
const statuses: CampaignStatus[] = ["DRAFT", "VALIDATING", "SCHEDULED", "SENDING", "FINISHED", "PAUSED", "CANCELLED", "FAILED"];
check("un borrador se puede cancelar", canTransition("DRAFT", "CANCELLED"));
check("un borrador solo puede ir a programada (al confirmar) o a cancelada, nunca saltar al envío", canTransition("DRAFT", "SCHEDULED") && !canTransition("DRAFT", "SENDING") && !canTransition("DRAFT", "FINISHED") && !canTransition("DRAFT", "PAUSED"));
check("una cancelada no vuelve a borrador ni a ningún estado", statuses.every((s) => !canTransition("CANCELLED", s)));
check("una finalizada o fallida no se cancela ni se reanuda", statuses.every((s) => !canTransition("FINISHED", s) && !canTransition("FAILED", s)));
check("se puede cancelar lo que todavía no terminó (borrador, programada, enviando, pausada)", (["DRAFT", "SCHEDULED", "SENDING", "PAUSED"] as CampaignStatus[]).every((s) => canTransition(s, "CANCELLED")));
check("solo el borrador es editable", EDITABLE_STATUSES.length === 1 && EDITABLE_STATUSES[0] === "DRAFT");
check("ningún canal está conectado, así que no se puede enviar", !isChannelConnected("EMAIL") && !isChannelConnected("WHATSAPP"));

// --- Composición de audiencias ----------------------------------------------------------------------------------------------
const DAY = 24 * 60 * 60 * 1000;
const order = (daysAgo: number, extra: Partial<OrderFact> = {}): OrderFact => ({
  at: NOW.getTime() - daysAgo * DAY, total: 5000, orderType: "PICKUP", productIds: [], categoryIds: [], usedCoupon: false, ...extra,
});
const cust = (id: string, orders: OrderFact[]): CustomerFacts => ({
  id, firstName: id, lastName: "", email: `${id}@example.com`, phone: "5491100000001", orders, consent: {},
});
const ALL = [cust("A", [order(45)]), cust("B", [order(60, { usedCoupon: true })]), cust("C", [order(2)]), cust("D", [order(90)])];
const inactive: SegmentFilter = { match: "all", conditions: [{ type: "lastOrder", when: "olderThan", days: 30 }] };
const coupon: SegmentFilter = { match: "all", conditions: [{ type: "usedCoupon", used: true }] };
const everyone: SegmentFilter = { match: "all", conditions: [] };
const ids = (r: { matched: CustomerFacts[] }) => r.matched.map((c) => c.id).sort().join(",");
const composed = composeAudience(ALL, inactive, [], NOW.getTime());
check("sin exclusiones: la audiencia elegida tal cual (A, B, D)", ids(composed) === "A,B,D" && composed.removedByExclusion === 0);
const withExclusion = composeAudience(ALL, inactive, [coupon], NOW.getTime());
check("excluyendo a quienes usaron cupón: A y D, y se informa que se sacó 1 (B)", ids(withExclusion) === "A,D" && withExclusion.removedByExclusion === 1, ids(withExclusion));
const twoExclusions = composeAudience(ALL, everyone, [coupon, { match: "all", conditions: [{ type: "lastOrder", when: "withinLast", days: 10 }] }], NOW.getTime());
check("varias exclusiones se suman (todos menos B y C)", ids(twoExclusions) === "A,D" && twoExclusions.removedByExclusion === 2, ids(twoExclusions));
check("excluir una audiencia vacía no saca a nadie", composeAudience(ALL, inactive, [{ match: "all", conditions: [{ type: "ordersCount", op: "gte", value: 99 }] }], NOW.getTime()).removedByExclusion === 0);

console.log(results.join("\n"));
console.log(failed === 0 ? "TODO OK" : `${failed} FALLAS`);
process.exit(failed === 0 ? 0 : 1);
