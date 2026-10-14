import type { OrderType, StockUnit } from "@prisma/client";
import { UNIT_INFO, unitText } from "@/lib/stock";
import { formatCurrency } from "@/types";
import type {
  InsightDTO,
  InsightKind,
  IntelligenceDTO,
  PeriodDTO,
  ProductSalesDTO,
  ProfitRowDTO,
  ProfitabilityDTO,
  PurchaseDTO,
  PurchaseRowDTO,
  SalesDTO,
  WeekdayDTO,
} from "@/lib/intelligence-shared";

// Motor de Blend Intelligence V1: recibe los datos ya leídos y devuelve los
// mensajes. No toca la base: así se puede probar con datos inventados. Todo son
// reglas y cuentas simples, explicables; nada de modelos.
//
// Reglas de confianza que se cumplen acá:
//  - sin historial suficiente no se recomienda nada (y se dice por qué);
//  - cada mensaje trae los datos de origen y el período usado;
//  - lo medido ("fact") se separa de lo estimado ("estimate");
//  - con datos incompletos (insumo sin costo) no se calcula el margen.

const DAY_MS = 24 * 60 * 60 * 1000;
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

// Historial mínimo (días) para empezar a interpretar, y ventana máxima de análisis.
const MIN_HISTORY_DAYS = 14;
const MAX_WINDOW_DAYS = 28;
// Pedidos mínimos en el período para hablar de días, horarios o tendencias.
const MIN_ORDERS = 20;
// Unidades mínimas de un producto para decir que creció o cayó.
const MIN_PRODUCT_UNITS = 10;
const PRODUCT_CHANGE = 0.3;
const REVENUE_DROP = 0.15;
// Suba de costo (contra la compra anterior) que merece un aviso, y la que es grave.
const COST_RISE = 0.05;
const COST_RISE_HIGH = 0.15;
const COST_LOOKBACK_DAYS = 90;
// Merma: parte de lo que salió del insumo que se tiró.
const WASTE_SHARE = 0.1;
// Food cost a partir del cual un producto se marca como caro de hacer.
export const FOOD_COST_HIGH = 0.4;
const PURCHASE_HORIZON_DAYS = 7;
const MAX_PRIORITIES = 5;

export interface EngineOrder {
  createdAt: Date;
  orderType: OrderType;
  total: number;
  items: { productId: string | null; name: string; quantity: number; price: number; optionsPrice: number }[];
}

export interface EngineProduct {
  id: string;
  name: string;
  price: number;
  discountPrice: number | null;
  available: boolean;
}

export interface EngineItem {
  id: string;
  name: string;
  unit: StockUnit;
  unitLabel: string | null;
  // En unidad base.
  quantity: number;
  minQuantity: number;
  // Por unidad de control (por kg, por litro, por unidad).
  lastCost: number | null;
  active: boolean;
}

export interface EngineRecipeLine {
  productId: string;
  itemId: string;
  // En unidad base del insumo.
  quantity: number;
  appliesTo: "ALWAYS" | "DELIVERY" | "PICKUP";
}

export interface EngineMovement {
  itemId: string;
  type: "SALE" | "REVERSAL" | "WASTE";
  // Con signo, en unidad base.
  delta: number;
  occurredAt: Date;
}

export interface EngineEntry {
  itemId: string;
  unitCost: number;
  occurredAt: Date;
}

export interface EngineInput {
  now: Date;
  stockEnabled: boolean;
  stockStartedAt: Date | null;
  firstOrderAt: Date | null;
  // Pedidos aceptados de los últimos 56 días.
  orders: EngineOrder[];
  products: EngineProduct[];
  items: EngineItem[];
  recipe: EngineRecipeLine[];
  // Salidas y mermas de los últimos 28 días.
  movements: EngineMovement[];
  // Compras con costo, de la más nueva a la más vieja.
  entries: EngineEntry[];
}

// --- Utilidades ---------------------------------------------------------------

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

function arParts(d: Date): { day: number; hour: number } {
  const s = new Date(d.getTime() - AR_OFFSET_MS);
  return { day: s.getUTCDay(), hour: s.getUTCHours() };
}

function num(n: number, digits = 1): string {
  return n.toLocaleString("es-AR", { maximumFractionDigits: digits });
}

function pct(n: number): string {
  return `${num(Math.abs(n) * 100, 0)}%`;
}

function dayLabel(d: Date): string {
  return d.toLocaleDateString("es-AR", {
    day: "numeric",
    month: "short",
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

function toCtl(base: number, unit: StockUnit): number {
  return base / UNIT_INFO[unit].factor;
}

// Cantidad "redonda" para comprar: se sube al múltiplo cómodo de la unidad (la
// compra sugerida es aproximada, no al gramo).
function niceUp(raw: number, unit: StockUnit): number {
  if (raw <= 0) return 0;
  if (unit === "KG" || unit === "L") return Math.ceil(raw * 2) / 2;
  if (unit === "G" || unit === "ML") return Math.ceil(raw / 50) * 50;
  return Math.ceil(raw);
}

// Largo de la ventana de análisis: semanas enteras (así cada día de la semana
// aparece la misma cantidad de veces) y como mucho la mitad del historial, para
// poder comparar contra el período anterior de igual largo. 0 = no alcanza.
function windowDays(historyDays: number): number {
  if (historyDays < MIN_HISTORY_DAYS) return 0;
  return Math.min(MAX_WINDOW_DAYS, Math.floor(historyDays / 14) * 7);
}

function period(now: Date, days: number): PeriodDTO {
  return { from: new Date(now.getTime() - days * DAY_MS).toISOString(), to: now.toISOString(), days };
}

function periodText(p: PeriodDTO): string {
  return `${dayLabel(new Date(p.from))} al ${dayLabel(new Date(p.to))} (${p.days} días)`;
}

const NO_HISTORY = (days: number) =>
  `Todavía no hay historial suficiente: Blend Intelligence necesita al menos ${MIN_HISTORY_DAYS} días de datos y llevás ${Math.max(0, Math.floor(days))}.`;

// --- Mensajes -------------------------------------------------------------------

type Scored = InsightDTO & { score: number };

const SEVERITY_BASE = { high: 100, medium: 60, info: 20 } as const;

function insight(
  base: Omit<InsightDTO, "ref"> & { ref?: string | null },
  bonus = 0
): Scored {
  // Los títulos son oraciones; algunas unidades ya traen punto ("u.").
  const title = base.title.endsWith(".") ? base.title : `${base.title}.`;
  return { ...base, title, ref: base.ref ?? null, score: SEVERITY_BASE[base.severity] + bonus };
}

// --- Motor --------------------------------------------------------------------------

export function buildIntelligence(input: EngineInput): IntelligenceDTO {
  const { now } = input;
  const insights: Scored[] = [];

  // Historial de pedidos y ventana de ventas.
  const salesHistory = input.firstOrderAt ? (now.getTime() - input.firstOrderAt.getTime()) / DAY_MS : 0;
  const W = windowDays(salesHistory);

  const curStart = new Date(now.getTime() - W * DAY_MS);
  const prevStart = new Date(now.getTime() - 2 * W * DAY_MS);
  const curOrders = W ? input.orders.filter((o) => o.createdAt >= curStart) : [];
  const prevOrders = W
    ? input.orders.filter((o) => o.createdAt >= prevStart && o.createdAt < curStart)
    : [];

  const sales = buildSales(now, W, salesHistory, curOrders, prevOrders);

  // Compra sugerida y rentabilidad dependen del stock (recetas, existencias, costos).
  const stockHistory = input.stockStartedAt ? (now.getTime() - input.stockStartedAt.getTime()) / DAY_MS : 0;
  const Ws = input.stockEnabled ? windowDays(stockHistory) : 0;

  const recipeByItem = new Map<string, Set<string>>();
  const recipeByProduct = new Map<string, EngineRecipeLine[]>();
  for (const l of input.recipe) {
    if (!recipeByItem.has(l.itemId)) recipeByItem.set(l.itemId, new Set());
    recipeByItem.get(l.itemId)!.add(l.productId);
    if (!recipeByProduct.has(l.productId)) recipeByProduct.set(l.productId, []);
    recipeByProduct.get(l.productId)!.push(l);
  }
  const productName = new Map(input.products.map((p) => [p.id, p.name]));
  const itemById = new Map(input.items.map((i) => [i.id, i]));

  const purchase = buildPurchase(input, Ws, stockHistory, recipeByItem);
  const profitability = buildProfitability(input, W, curOrders, recipeByProduct, sales);

  if (input.stockEnabled) {
    stockAlerts(input, purchase, recipeByItem, insights);
    costAlerts(input, recipeByItem, productName, itemById, insights);
    if (Ws) wasteAlerts(input, Ws, itemById, insights);
  }
  salesInsightsFor(sales, W, profitability, insights);
  purchaseInsight(purchase, insights);
  profitInsights(profitability, insights);

  insights.sort((a, b) => b.score - a.score);
  const all: InsightDTO[] = insights.map(({ score: _score, ...rest }) => rest);

  return {
    generatedAt: now.toISOString(),
    stockEnabled: input.stockEnabled,
    priorities: pickPriorities(insights),
    insights: all,
    purchase,
    profitability,
    sales,
  };
}

// Los 3 a 5 mensajes del resumen: los más importantes, sin que un solo tipo (por
// ejemplo diez insumos con stock bajo) tape al resto.
function pickPriorities(sorted: Scored[]): InsightDTO[] {
  const picked: Scored[] = [];
  const perKind = new Map<InsightKind, number>();
  for (const i of sorted) {
    if (picked.length >= MAX_PRIORITIES) break;
    const n = perKind.get(i.kind) ?? 0;
    if (n >= 2) continue;
    perKind.set(i.kind, n + 1);
    picked.push(i);
  }
  for (const i of sorted) {
    if (picked.length >= MAX_PRIORITIES) break;
    if (!picked.includes(i)) picked.push(i);
  }
  return picked.sort((a, b) => b.score - a.score).map(({ score: _score, ...rest }) => rest);
}

// --- Ventas ---------------------------------------------------------------------------

function buildSales(
  now: Date,
  W: number,
  history: number,
  cur: EngineOrder[],
  prev: EngineOrder[]
): SalesDTO {
  const empty: SalesDTO = {
    period: null,
    reason: null,
    orders: 0,
    revenue: 0,
    prevOrders: 0,
    prevRevenue: 0,
    weekdays: [],
    hours: [],
    busiestBlock: null,
    products: [],
  };
  if (!W) return { ...empty, reason: NO_HISTORY(history) };

  const revenue = cur.reduce((s, o) => s + o.total, 0);
  const prevRevenue = prev.reduce((s, o) => s + o.total, 0);

  const weekdays: WeekdayDTO[] = WEEKDAYS.map((label, day) => ({ day, label, orders: 0, revenue: 0 }));
  const hourOrders = new Array<number>(24).fill(0);
  for (const o of cur) {
    const { day, hour } = arParts(o.createdAt);
    weekdays[day].orders++;
    weekdays[day].revenue += o.total;
    hourOrders[hour]++;
  }

  // Franja de 2 horas seguidas con más pedidos.
  let busiestBlock: SalesDTO["busiestBlock"] = null;
  for (let h = 0; h < 24; h++) {
    const n = hourOrders[h] + hourOrders[(h + 1) % 24];
    if (n > 0 && (!busiestBlock || n > busiestBlock.orders)) {
      busiestBlock = { fromHour: h, toHour: (h + 2) % 24, orders: n };
    }
  }

  const agg = (orders: EngineOrder[]) => {
    const m = new Map<string, { productId: string | null; name: string; units: number; revenue: number }>();
    for (const o of orders) {
      for (const it of o.items) {
        const key = it.productId ? `p:${it.productId}` : `n:${it.name}`;
        const row = m.get(key) ?? { productId: it.productId, name: it.name, units: 0, revenue: 0 };
        row.units += it.quantity;
        row.revenue += (it.price + it.optionsPrice) * it.quantity;
        row.name = it.name;
        m.set(key, row);
      }
    }
    return m;
  };
  const curAgg = agg(cur);
  const prevAgg = agg(prev);
  const products: ProductSalesDTO[] = [...curAgg.entries()]
    .map(([key, r]) => {
      const before = prevAgg.get(key)?.units ?? 0;
      return {
        productId: r.productId,
        name: r.name,
        units: r.units,
        prevUnits: before,
        revenue: r.revenue,
        change: before > 0 ? (r.units - before) / before : null,
      };
    })
    .sort((a, b) => b.units - a.units);

  return {
    period: period(now, W),
    reason: cur.length < MIN_ORDERS
      ? `Hay pocos pedidos en el período (${cur.length}): hacen falta al menos ${MIN_ORDERS} para sacar conclusiones.`
      : null,
    orders: cur.length,
    revenue,
    prevOrders: prev.length,
    prevRevenue,
    weekdays,
    hours: hourOrders.map((orders, hour) => ({ hour, orders })),
    busiestBlock,
    products,
  };
}

function salesInsightsFor(
  sales: SalesDTO,
  W: number,
  profit: ProfitabilityDTO,
  out: Scored[]
): void {
  if (!sales.period || sales.reason) return;
  const p = sales.period;
  const basisPeriod = `Período: ${periodText(p)}`;

  // Caída general de la facturación (solo si el período anterior tiene base).
  if (sales.prevOrders >= MIN_ORDERS && sales.prevRevenue > 0) {
    const change = (sales.revenue - sales.prevRevenue) / sales.prevRevenue;
    if (change <= -REVENUE_DROP) {
      out.push(
        insight(
          {
            id: "sales-revenue-drop",
            kind: "sales",
            severity: "medium",
            certainty: "fact",
            title: `La facturación bajó ${pct(change)} contra el período anterior.`,
            why: "Una caída sostenida pesa más que un mal día y conviene ubicar de dónde viene.",
            check: "Mirá qué productos, días u horarios cayeron en la pestaña Ventas.",
            basis: [
              `Este período: ${formatCurrency(sales.revenue)} en ${sales.orders} pedidos`,
              `Período anterior: ${formatCurrency(sales.prevRevenue)} en ${sales.prevOrders} pedidos`,
              basisPeriod,
            ],
            tab: "alertas",
          },
          Math.min(30, Math.abs(change) * 60)
        )
      );
    }
  }

  // Productos que crecen o caen.
  const top5 = new Set(sales.products.slice(0, 5).map((x) => x.name));
  for (const pr of sales.products) {
    if (pr.change === null) continue;
    const base = `Período anterior: ${pr.prevUnits} u. · este período: ${pr.units} u.`;
    if (pr.change <= -PRODUCT_CHANGE && pr.prevUnits >= MIN_PRODUCT_UNITS) {
      out.push(
        insight(
          {
            id: `sales-drop-${pr.productId ?? pr.name}`,
            kind: "sales",
            severity: "medium",
            certainty: "fact",
            title: `${pr.name} bajó ${pct(pr.change)} sus unidades contra el período anterior.`,
            why: top5.has(pr.name)
              ? "Es uno de tus productos más vendidos: su caída se nota en la facturación."
              : "Venía vendiéndose y bajó de forma relevante.",
            check: "Revisá si hubo faltantes, cambios de precio, de foto o de lugar en la carta.",
            basis: [base, basisPeriod],
            tab: "alertas",
            ref: pr.productId ?? pr.name,
          },
          top5.has(pr.name) ? 10 : 0
        )
      );
    } else if (pr.change >= PRODUCT_CHANGE && pr.units >= MIN_PRODUCT_UNITS) {
      out.push(
        insight(
          {
            id: `sales-grow-${pr.productId ?? pr.name}`,
            kind: "sales",
            severity: "info",
            certainty: "fact",
            title: `${pr.name} aumentó ${pct(pr.change)} sus unidades contra el período anterior.`,
            why: "Si sigue así, va a pedir más insumos y conviene tenerlo en cuenta al comprar.",
            check: "Fijate si su margen acompaña en la pestaña Rentabilidad.",
            basis: [base, basisPeriod],
            tab: "ventas",
            ref: pr.productId ?? pr.name,
          },
          Math.min(10, pr.change * 10)
        )
      );
    }
  }

  // Producto más vendido.
  const best = sales.products[0];
  if (best) {
    const totalUnits = sales.products.reduce((s, x) => s + x.units, 0);
    out.push(
      insight({
        id: "sales-top-product",
        kind: "sales",
        severity: "info",
        certainty: "fact",
        title: `${best.name} es tu producto más vendido: ${best.units} unidades.`,
        why: `Representa el ${pct(best.units / totalUnits)} de las unidades vendidas.`,
        check: "Asegurate de tener siempre sus insumos y revisá que su margen sea bueno.",
        basis: [`${best.units} de ${totalUnits} unidades vendidas`, basisPeriod],
        tab: "ventas",
        ref: best.productId ?? best.name,
      })
    );
  }

  // Día de mayor y menor facturación: con una sola semana cada día aparece una
  // vez y sería ruido.
  if (W >= 14) {
    const days = sales.weekdays.filter((d) => d.orders > 0);
    if (days.length >= 3) {
      const hi = days.reduce((a, b) => (b.revenue > a.revenue ? b : a));
      const lo = days.reduce((a, b) => (b.revenue < a.revenue ? b : a));
      out.push(
        insight({
          id: "sales-best-day",
          kind: "sales",
          severity: "info",
          certainty: "fact",
          title: `El ${hi.label} es tu día de más facturación y el ${lo.label} el de menos.`,
          why: "Te sirve para ordenar compras, personal y promociones.",
          check: `Pensá una promo para el ${lo.label} o reforzá el ${hi.label}.`,
          basis: [
            `${hi.label}: ${formatCurrency(hi.revenue)} en ${hi.orders} pedidos`,
            `${lo.label}: ${formatCurrency(lo.revenue)} en ${lo.orders} pedidos`,
            basisPeriod,
          ],
          tab: "ventas",
        })
      );
    }
  }

  if (sales.busiestBlock) {
    const b = sales.busiestBlock;
    out.push(
      insight({
        id: "sales-busiest-block",
        kind: "sales",
        severity: "info",
        certainty: "fact",
        title: `Tu franja de más pedidos es de ${b.fromHour} a ${b.toHour} h.`,
        why: "Es cuando la cocina tiene que estar lista y con los insumos a mano.",
        check: "Revisá la preparación previa y la dotación en ese horario.",
        basis: [`${b.orders} pedidos en esa franja (horario de Argentina)`, basisPeriod],
        tab: "ventas",
      })
    );
  }

  // Producto con mejor margen (solo si hay costo completo y ventas).
  const rated = profit.rows.filter((r) => r.margin !== null && r.units > 0);
  if (rated.length >= 2) {
    const m = rated.reduce((a, b) => (b.margin! > a.margin! ? b : a));
    out.push(
      insight({
        id: "profit-best-margin",
        kind: "profit",
        severity: "info",
        certainty: "fact",
        title: `${m.name} es tu producto con mejor margen: ${formatCurrency(m.margin!)} por unidad.`,
        why: "Cada venta de este producto te deja más que las de los demás.",
        check: "Si querés mejorar la rentabilidad, ofrecelo más (combos, destacado en la carta).",
        basis: [
          `Precio ${formatCurrency(m.price)} · costo ${formatCurrency(m.cost!)} · food cost ${pct(m.foodCost!)}`,
          basisPeriod,
        ],
        tab: "rentabilidad",
        ref: m.productId,
      })
    );
  }
}

// --- Stock: alertas ---------------------------------------------------------------------

function stockAlerts(
  input: EngineInput,
  purchase: PurchaseDTO,
  recipeByItem: Map<string, Set<string>>,
  out: Scored[]
): void {
  const rows = new Map(purchase.rows.map((r) => [r.itemId, r]));
  for (const i of input.items) {
    if (!i.active) continue;
    const uses = recipeByItem.get(i.id)?.size ?? 0;
    const text = unitText(i.unit, i.unitLabel);
    const qty = toCtl(i.quantity, i.unit);
    const min = toCtl(i.minQuantity, i.unit);
    const usedIn = uses > 0 ? `Se usa en ${uses} ${uses === 1 ? "producto" : "productos"}` : "No está en ninguna receta";
    const row = rows.get(i.id);
    const coverage = row?.coverageDays != null ? `Al ritmo reciente alcanzaría para ~${num(row.coverageDays)} días (estimación)` : null;

    if (i.quantity < 0) {
      out.push(
        insight(
          {
            id: `stock-negative-${i.id}`,
            kind: "stock",
            severity: "medium",
            certainty: "fact",
            title: `${i.name} figura en negativo (${num(qty)} ${text}).`,
            why: "Se vendió más de lo que había cargado: el stock real no coincide con el del sistema.",
            check: "Cargá la compra que falta o hacé un ajuste por conteo físico.",
            basis: [`Existencias: ${num(qty)} ${text}`, usedIn],
            tab: "alertas",
            ref: i.id,
          },
          uses
        )
      );
    } else if (i.quantity === 0) {
      out.push(
        insight(
          {
            id: `stock-out-${i.id}`,
            kind: "stock",
            severity: "high",
            certainty: "fact",
            title: `${i.name} se quedó sin stock.`,
            why:
              uses > 0
                ? `Los productos que lo usan pueden no estar disponibles (${usedIn.toLowerCase()}).`
                : "Todavía no está en ninguna receta, así que no frena ventas.",
            check: "Revisá la reposición.",
            basis: [`Existencias: 0 ${text}`, usedIn],
            tab: "alertas",
            ref: i.id,
          },
          uses * 2
        )
      );
    } else if (i.minQuantity > 0 && i.quantity <= i.minQuantity) {
      out.push(
        insight(
          {
            id: `stock-low-${i.id}`,
            kind: "stock",
            // Si además, al ritmo reciente, alcanza para menos de 2 días, es urgente.
            severity: row?.coverageDays != null && row.coverageDays < 2 ? "high" : "medium",
            certainty: "fact",
            title: `${i.name} está por debajo del mínimo: quedan ${num(qty)} ${text}`,
            why:
              uses > 0
                ? "Si se acaba, vas a tener productos que no se pueden vender."
                : "Llegó al mínimo que cargaste.",
            check: "Revisá la reposición y la compra sugerida.",
            basis: [
              `Existencias: ${num(qty)} ${text} · mínimo: ${num(min)} ${text}`,
              usedIn,
              ...(coverage ? [coverage] : []),
            ],
            tab: "alertas",
            ref: i.id,
          },
          uses
        )
      );
    }
  }
}

// --- Costos ------------------------------------------------------------------------------

function costAlerts(
  input: EngineInput,
  recipeByItem: Map<string, Set<string>>,
  productName: Map<string, string>,
  itemById: Map<string, EngineItem>,
  out: Scored[]
): void {
  // Las dos compras más recientes con costo de cada insumo.
  const last = new Map<string, EngineEntry[]>();
  for (const e of input.entries) {
    const list = last.get(e.itemId) ?? [];
    if (list.length < 2) {
      list.push(e);
      last.set(e.itemId, list);
    }
  }

  const rises: { item: EngineItem; change: number; affected: string[]; cur: EngineEntry; prev: EngineEntry }[] = [];
  for (const [itemId, [cur, prev]] of last) {
    if (!cur || !prev || prev.unitCost <= 0) continue;
    const item = itemById.get(itemId);
    if (!item) continue;
    if (input.now.getTime() - cur.occurredAt.getTime() > COST_LOOKBACK_DAYS * DAY_MS) continue;
    const change = (cur.unitCost - prev.unitCost) / prev.unitCost;
    // Un cambio de unidad de control (kg -> g) se vería como una suba absurda.
    if (change < COST_RISE || change > 3) continue;
    const affected = [...(recipeByItem.get(itemId) ?? [])]
      .map((pid) => productName.get(pid))
      .filter((n): n is string => !!n);
    rises.push({ item, change, affected, cur, prev });
  }

  // El insumo cuya suba toca más recetas lo dice el propio mensaje.
  const maxAffected = Math.max(0, ...rises.map((r) => r.affected.length));
  for (const r of rises) {
    const text = unitText(r.item.unit, r.item.unitLabel);
    const n = r.affected.length;
    const names = r.affected.slice(0, 4).join(", ") + (n > 4 ? ` y ${n - 4} más` : "");
    out.push(
      insight(
        {
          id: `cost-rise-${r.item.id}`,
          kind: "costs",
          severity: r.change >= COST_RISE_HIGH ? "high" : "medium",
          certainty: "fact",
          title: `${r.item.name} aumentó ${pct(r.change)} respecto de la compra anterior.`,
          why:
            n > 0
              ? `Puede afectar la rentabilidad de ${n === 1 ? "1 producto" : `${n} productos`}: ${names}.${n === maxAffected && n > 1 ? " Es el insumo cuya suba toca más recetas." : ""}`
              : "Todavía no está en ninguna receta, así que no cambia el margen de ningún producto.",
          check: "Mirá el food cost de esos productos en Rentabilidad y evaluá el precio o el proveedor.",
          basis: [
            `Compra anterior: ${formatCurrency(r.prev.unitCost)} por ${text} (${dayLabel(r.prev.occurredAt)})`,
            `Última compra: ${formatCurrency(r.cur.unitCost)} por ${text} (${dayLabel(r.cur.occurredAt)})`,
          ],
          tab: "alertas",
          ref: r.item.id,
        },
        Math.min(25, r.change * 100) + n * 3
      )
    );
  }
}

// --- Mermas --------------------------------------------------------------------------------

function wasteAlerts(
  input: EngineInput,
  Ws: number,
  itemById: Map<string, EngineItem>,
  out: Scored[]
): void {
  const since = new Date(input.now.getTime() - Ws * DAY_MS);
  const per = new Map<string, { consumed: number; waste: number; count: number }>();
  for (const m of input.movements) {
    if (m.occurredAt < since) continue;
    const row = per.get(m.itemId) ?? { consumed: 0, waste: 0, count: 0 };
    if (m.type === "WASTE") {
      row.waste += -m.delta;
      row.count++;
    } else {
      row.consumed += -m.delta;
    }
    per.set(m.itemId, row);
  }
  const p = period(input.now, Ws);
  for (const [itemId, r] of per) {
    const item = itemById.get(itemId);
    if (!item || r.waste <= 0 || r.count < 2) continue;
    const total = Math.max(0, r.consumed) + r.waste;
    const share = r.waste / total;
    if (share < WASTE_SHARE) continue;
    const text = unitText(item.unit, item.unitLabel);
    const wasted = toCtl(r.waste, item.unit);
    const value = item.lastCost != null ? wasted * item.lastCost : null;
    out.push(
      insight(
        {
          id: `waste-${itemId}`,
          kind: "waste",
          severity: "medium",
          certainty: "fact",
          title: `${item.name}: se registró ${pct(share)} de merma sobre lo que salió.`,
          why: "Es mercadería que compraste y no se vendió.",
          check: "Revisá los motivos de las mermas y cuánto comprás de una vez.",
          basis: [
            `${num(wasted)} ${text} de merma en ${r.count} registros${value != null ? ` (≈ ${formatCurrency(value)} al último costo)` : ""}`,
            `Período: ${periodText(p)}`,
          ],
          tab: "alertas",
          ref: itemId,
        },
        Math.min(15, share * 50)
      )
    );
  }
}

// --- Compra sugerida ------------------------------------------------------------------------

function buildPurchase(
  input: EngineInput,
  Ws: number,
  stockHistory: number,
  recipeByItem: Map<string, Set<string>>
): PurchaseDTO {
  const base: PurchaseDTO = { period: null, horizonDays: PURCHASE_HORIZON_DAYS, reason: null, rows: [] };
  if (!input.stockEnabled) {
    return { ...base, reason: "Necesita el control de stock activado para conocer lo que consumís." };
  }
  if (!Ws) return { ...base, reason: NO_HISTORY(stockHistory).replace("de datos", "de consumo de stock") };

  const since = new Date(input.now.getTime() - Ws * DAY_MS);
  const consumed = new Map<string, number>();
  for (const m of input.movements) {
    if (m.occurredAt < since || m.type === "WASTE") continue;
    consumed.set(m.itemId, (consumed.get(m.itemId) ?? 0) - m.delta);
  }

  const weeks = Ws / 7;
  const rows: PurchaseRowDTO[] = [];
  for (const i of input.items) {
    if (!i.active) continue;
    const used = consumed.get(i.id) ?? 0;
    if (used <= 0 || !recipeByItem.has(i.id)) continue;

    const expected = toCtl(used / weeks, i.unit);
    const stock = Math.max(0, toCtl(i.quantity, i.unit));
    const safety = toCtl(i.minQuantity, i.unit);
    const suggested = niceUp(expected + safety - stock, i.unit);
    const perDay = expected / PURCHASE_HORIZON_DAYS;
    rows.push({
      itemId: i.id,
      name: i.name,
      unitText: unitText(i.unit, i.unitLabel),
      stock: round(stock),
      expected: round(expected),
      safety: round(safety),
      suggested,
      coverageDays: perDay > 0 ? round(stock / perDay) : null,
      noSafety: i.minQuantity <= 0,
      status: suggested > 0 ? "BUY" : "OK",
    });
  }
  rows.sort(
    (a, b) =>
      (a.status === "BUY" ? 0 : 1) - (b.status === "BUY" ? 0 : 1) ||
      (a.coverageDays ?? Infinity) - (b.coverageDays ?? Infinity)
  );
  return { ...base, period: period(input.now, Ws), rows };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function purchaseInsight(purchase: PurchaseDTO, out: Scored[]): void {
  if (!purchase.period) return;
  const buy = purchase.rows.filter((r) => r.status === "BUY");
  if (buy.length === 0) return;
  const urgent = buy.filter((r) => r.coverageDays != null && r.coverageDays < 3).length;
  out.push(
    insight(
      {
        id: "purchase-suggested",
        kind: "purchase",
        severity: urgent > 0 ? "medium" : "info",
        certainty: "estimate",
        title: `Revisá la compra sugerida: ${buy.length === 1 ? "1 insumo conviene reponerlo" : `${buy.length} insumos conviene reponerlos`} para los próximos ${purchase.horizonDays} días.`,
        why: "Es una estimación según lo que consumiste en las últimas semanas, no una certeza.",
        check: "Mirá la cuenta de cada insumo y ajustala a lo que sabés que viene (feriados, eventos).",
        basis: [
          ...buy.slice(0, 3).map(
            (r) =>
              `${r.name}: tenés ${num(r.stock)} ${r.unitText}, esperado ${num(r.expected)}, seguridad ${num(r.safety)} → ~${num(r.suggested)} ${r.unitText}`
          ),
          `Período usado: ${periodText(purchase.period!)}`,
        ],
        tab: "compra",
      },
      urgent * 5
    )
  );
}

// --- Rentabilidad ---------------------------------------------------------------------------

function buildProfitability(
  input: EngineInput,
  W: number,
  cur: EngineOrder[],
  recipeByProduct: Map<string, EngineRecipeLine[]>,
  sales: SalesDTO
): ProfitabilityDTO {
  const base: ProfitabilityDTO = {
    period: sales.period,
    reason: null,
    rows: [],
    withoutRecipe: 0,
    channelWeighted: false,
    foodCostHigh: FOOD_COST_HIGH,
  };
  if (!input.stockEnabled) {
    return { ...base, reason: "Necesita el control de stock activado: el costo sale de las recetas y de las compras de insumos." };
  }

  const itemById = new Map(input.items.map((i) => [i.id, i]));
  const unitsById = new Map(sales.products.filter((p) => p.productId).map((p) => [p.productId!, p]));

  // Cuánto de cada producto se vende por envío (para repartir el costo de los
  // insumos que solo aplican a un canal, como la caja de delivery).
  const channel = new Map<string, { delivery: number; total: number }>();
  let allDelivery = 0;
  let allTotal = 0;
  for (const o of cur) {
    for (const it of o.items) {
      allTotal += it.quantity;
      if (o.orderType === "DELIVERY") allDelivery += it.quantity;
      if (!it.productId) continue;
      const c = channel.get(it.productId) ?? { delivery: 0, total: 0 };
      c.total += it.quantity;
      if (o.orderType === "DELIVERY") c.delivery += it.quantity;
      channel.set(it.productId, c);
    }
  }
  const generalShare = allTotal > 0 ? allDelivery / allTotal : 0.5;

  let channelWeighted = false;
  let withoutRecipe = 0;
  const rows: ProfitRowDTO[] = [];
  for (const p of input.products) {
    const lines = recipeByProduct.get(p.id);
    const sold = unitsById.get(p.id);
    if (!lines || lines.length === 0) {
      if (p.available) withoutRecipe++;
      continue;
    }
    if (!p.available && !sold) continue;

    const price = p.discountPrice ?? p.price;
    const c = channel.get(p.id);
    const deliveryShare = c && c.total > 0 ? c.delivery / c.total : generalShare;

    let cost = 0;
    const missing: string[] = [];
    for (const l of lines) {
      const item = itemById.get(l.itemId);
      if (!item) continue;
      if (item.lastCost == null) {
        missing.push(item.name);
        continue;
      }
      let weight = 1;
      if (l.appliesTo === "DELIVERY") {
        weight = deliveryShare;
        channelWeighted = true;
      } else if (l.appliesTo === "PICKUP") {
        weight = 1 - deliveryShare;
        channelWeighted = true;
      }
      cost += toCtl(l.quantity, item.unit) * item.lastCost * weight;
    }

    const complete = missing.length === 0 && price > 0;
    const finalCost = complete ? cost : null;
    rows.push({
      productId: p.id,
      name: p.name,
      price,
      cost: finalCost === null ? null : Math.round(finalCost),
      foodCost: finalCost === null ? null : finalCost / price,
      margin: finalCost === null ? null : Math.round(price - finalCost),
      units: sold?.units ?? 0,
      revenue: sold?.revenue ?? 0,
      flags: finalCost === null ? ["INCOMPLETE_COST"] : [],
      missingCosts: missing,
    });
  }

  // "Popular" = vende al menos como la mediana de los productos que se venden.
  if (W && !sales.reason) {
    const sellers = rows.filter((r) => r.units > 0 && r.foodCost !== null).map((r) => r.units).sort((a, b) => a - b);
    const median = sellers.length >= 4 ? sellers[Math.floor(sellers.length / 2)] : null;
    for (const r of rows) {
      if (r.foodCost !== null && r.foodCost >= FOOD_COST_HIGH) {
        r.flags.push("HIGH_FOOD_COST");
        if (median !== null && r.units >= median) r.flags.push("POPULAR_LOW_MARGIN");
      }
    }
  } else {
    for (const r of rows) {
      if (r.foodCost !== null && r.foodCost >= FOOD_COST_HIGH) r.flags.push("HIGH_FOOD_COST");
    }
  }

  rows.sort((a, b) => b.units - a.units || b.revenue - a.revenue || a.name.localeCompare(b.name));
  return {
    ...base,
    reason: rows.length === 0 ? "Todavía no hay productos con receta cargada." : null,
    rows,
    withoutRecipe,
    channelWeighted,
  };
}

function profitInsights(profit: ProfitabilityDTO, out: Scored[]): void {
  const popular = profit.rows.filter((r) => r.flags.includes("POPULAR_LOW_MARGIN"));
  for (const r of popular) {
    out.push(
      insight(
        {
          id: `profit-popular-low-${r.productId}`,
          kind: "profit",
          severity: "medium",
          certainty: "fact",
          title: `${r.name} se vende mucho pero deja poco margen (food cost ${pct(r.foodCost!)}).`,
          why: "Es de los que más sale, así que su costo alto te resta ganancia en cada venta.",
          check: "Revisá el precio, la receta o el costo de sus insumos principales.",
          basis: [
            `Precio ${formatCurrency(r.price)} · costo ${formatCurrency(r.cost!)} · margen ${formatCurrency(r.margin!)}`,
            `${r.units} unidades vendidas${profit.period ? ` · período: ${periodText(profit.period)}` : ""}`,
          ],
          tab: "rentabilidad",
          ref: r.productId,
        },
        Math.min(15, r.units / 5)
      )
    );
  }
  const high = profit.rows.filter(
    (r) => r.flags.includes("HIGH_FOOD_COST") && !r.flags.includes("POPULAR_LOW_MARGIN")
  );
  if (high.length > 0) {
    out.push(
      insight({
        id: "profit-high-food-cost",
        kind: "profit",
        severity: "info",
        certainty: "fact",
        title: `${high.length === 1 ? "1 producto tiene" : `${high.length} productos tienen`} un food cost de ${pct(FOOD_COST_HIGH)} o más.`,
        why: "Cuanto más alto el food cost, menos te queda de cada venta para cubrir el resto de los gastos.",
        check: "Mirá cuáles son en Rentabilidad y evaluá precio o receta.",
        basis: high.slice(0, 3).map((r) => `${r.name}: food cost ${pct(r.foodCost!)}`),
        tab: "rentabilidad",
      })
    );
  }
  const incomplete = profit.rows.filter((r) => r.flags.includes("INCOMPLETE_COST"));
  if (incomplete.length > 0) {
    const names = [...new Set(incomplete.flatMap((r) => r.missingCosts))];
    out.push(
      insight({
        id: "profit-incomplete",
        kind: "profit",
        severity: "info",
        certainty: "fact",
        title: `No se puede calcular el margen de ${incomplete.length === 1 ? "1 producto" : `${incomplete.length} productos`}: falta el costo de algún insumo.`,
        why: "Sin el costo de todos los insumos de la receta, el margen saldría mal; por eso no se calcula.",
        check: "Cargá una compra con costo de esos insumos en Stock.",
        basis: [names.length > 0 ? `Sin costo: ${names.slice(0, 5).join(", ")}${names.length > 5 ? "…" : ""}` : "Precio inválido"],
        tab: "rentabilidad",
      })
    );
  }
}
