import { normalizeArPhone } from "@/lib/phone";
import type { ConsentChannel, ConsentStatus } from "@/lib/marketing-shared";
import type {
  Condition,
  CountOp,
  ExclusionReason,
  OrderTypeFilter,
  SegmentFilter,
} from "@/lib/marketing-segments-shared";

// Motor de audiencias de Blend Marketing. Puro: no lee la base ni el reloj (la hora llega
// por parámetro), así se prueba con datos inventados. Las reglas de datos (pedido
// completado, fechas, gasto) están en marketing-segments-shared.ts.

const DAY_MS = 24 * 60 * 60 * 1000;

// Un pedido completado (entregado) de un cliente.
export interface OrderFact {
  // Cuándo se entregó (o se creó, si es un pedido viejo sin fecha de entrega), en ms.
  at: number;
  total: number;
  orderType: OrderTypeFilter;
  productIds: string[];
  categoryIds: string[];
  usedCoupon: boolean;
}

export interface CustomerFacts {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string;
  // Solo pedidos completados.
  orders: OrderFact[];
  // Estado actual del consentimiento por canal; sin entrada = nunca dio su consentimiento.
  consent: Partial<Record<ConsentChannel, ConsentStatus>>;
}

export interface CustomerStats {
  count: number;
  spent: number;
  firstAt: number | null;
  lastAt: number | null;
}

export function statsOf(orders: OrderFact[]): CustomerStats {
  let spent = 0;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  for (const o of orders) {
    spent += o.total;
    if (firstAt === null || o.at < firstAt) firstAt = o.at;
    if (lastAt === null || o.at > lastAt) lastAt = o.at;
  }
  return { count: orders.length, spent, firstAt, lastAt };
}

function inWindow(orders: OrderFact[], now: number, days: number | undefined): OrderFact[] {
  if (days === undefined) return orders;
  const cutoff = now - days * DAY_MS;
  return orders.filter((o) => o.at >= cutoff);
}

function compare(op: CountOp, actual: number, expected: number): boolean {
  if (op === "gte") return actual >= expected;
  if (op === "lte") return actual <= expected;
  // Los montos de pedidos son decimales: "exactamente" solo se usa con cantidades enteras.
  return actual === expected;
}

// Gasto mínimo para estar entre el X% que más gastó, calculado entre quienes compraron
// alguna vez. Con empates en el límite pueden entrar más del X%. null si nadie compró.
export function spendTopThreshold(all: CustomerFacts[], percent: number): number | null {
  const spends = all
    .map((c) => statsOf(c.orders).spent)
    .filter((s) => s > 0)
    .sort((a, b) => b - a);
  if (spends.length === 0) return null;
  const k = Math.max(1, Math.ceil((spends.length * percent) / 100));
  return spends[k - 1];
}

type Thresholds = Map<number, number | null>;

function matchesCondition(
  c: Condition,
  customer: CustomerFacts,
  all: CustomerFacts[],
  now: number,
  thresholds: Thresholds
): boolean {
  const orders = customer.orders;
  switch (c.type) {
    case "lastOrder": {
      const { lastAt } = statsOf(orders);
      if (lastAt === null) return false;
      const cutoff = now - c.days * DAY_MS;
      return c.when === "olderThan" ? lastAt < cutoff : lastAt >= cutoff;
    }
    case "ordersCount":
      return compare(c.op, inWindow(orders, now, c.days).length, c.value);
    case "totalSpent":
      return compare(c.op, statsOf(inWindow(orders, now, c.days)).spent, c.value);
    case "avgTicket": {
      const s = statsOf(orders);
      if (s.count === 0) return false;
      return compare(c.op, s.spent / s.count, c.value);
    }
    case "spendTop": {
      if (!thresholds.has(c.percent)) thresholds.set(c.percent, spendTopThreshold(all, c.percent));
      const threshold = thresholds.get(c.percent);
      const spent = statsOf(orders).spent;
      return threshold !== null && threshold !== undefined && spent > 0 && spent >= threshold;
    }
    case "boughtProduct": {
      const ids = new Set(c.productIds);
      const has = orders.some((o) => o.productIds.some((id) => ids.has(id)));
      return c.bought ? has : !has;
    }
    case "boughtCategory": {
      const ids = new Set(c.categoryIds);
      const has = orders.some((o) => o.categoryIds.some((id) => ids.has(id)));
      return c.bought ? has : !has;
    }
    case "orderType":
      return orders.some((o) => o.orderType === c.orderType);
    case "usedCoupon": {
      const has = orders.some((o) => o.usedCoupon);
      return c.used ? has : !has;
    }
  }
}

// Clientes que cumplen el filtro. `all` es toda la base del local: algunos filtros (el X%
// que más gastó) se miden contra ella, no solo contra los que ya pasaron otros filtros.
export function matchSegment(all: CustomerFacts[], filter: SegmentFilter, now: number): CustomerFacts[] {
  if (filter.conditions.length === 0) return all;
  const thresholds: Thresholds = new Map();
  return all.filter((customer) => {
    const test = (c: Condition) => matchesCondition(c, customer, all, now, thresholds);
    return filter.match === "all" ? filter.conditions.every(test) : filter.conditions.some(test);
  });
}

// --- Elegibilidad por canal -----------------------------------------------------------------

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Por qué este cliente NO puede recibir promociones por el canal; null si puede.
// Orden: la baja y la falta de consentimiento mandan sobre cualquier otro motivo. Un cliente
// sin consentimiento válido para el canal jamás es elegible, aunque cumpla el filtro.
// `recentlyContacted` = clientes que ya recibieron otra campaña dentro de la ventana de frecuencia.
export function exclusionReason(
  c: CustomerFacts,
  channel: ConsentChannel,
  recentlyContacted?: ReadonlySet<string>
): ExclusionReason | null {
  const consent = c.consent[channel];
  if (consent === "REVOKED") return "revoked";
  if (consent !== "GRANTED") return "no_consent";
  if (channel === "EMAIL") {
    const email = c.email?.trim() ?? "";
    if (!email) return "no_email";
    if (!EMAIL_PATTERN.test(email)) return "invalid_email";
  } else if (!normalizeArPhone(c.phone)) {
    return "invalid_phone";
  }
  // La frecuencia se mira al final: primero importa que se pueda contactar.
  if (recentlyContacted?.has(c.id)) return "recent_campaign";
  return null;
}

export interface ResolvedAudience {
  eligible: CustomerFacts[];
  excluded: { customerId: string; reason: ExclusionReason }[];
  reasons: Partial<Record<ExclusionReason, number>>;
}

// Audiencia final de un canal: quienes cumplen el filtro Y pueden recibir promociones por
// él, más el motivo de cada exclusión.
export function resolveAudience(
  matched: CustomerFacts[],
  channel: ConsentChannel,
  recentlyContacted?: ReadonlySet<string>
): ResolvedAudience {
  const eligible: CustomerFacts[] = [];
  const excluded: ResolvedAudience["excluded"] = [];
  const reasons: ResolvedAudience["reasons"] = {};
  for (const c of matched) {
    const reason = exclusionReason(c, channel, recentlyContacted);
    if (reason === null) {
      eligible.push(c);
    } else {
      excluded.push({ customerId: c.id, reason });
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    }
  }
  return { eligible, excluded, reasons };
}

// --- Composición de una audiencia de campaña -------------------------------------------------

export interface ComposedAudience {
  // Cumplen la audiencia elegida y no están en ninguna de las excluidas.
  matched: CustomerFacts[];
  // Cuántos se sacaron por estar en una audiencia excluida.
  removedByExclusion: number;
}

// Audiencia de una campaña: los clientes de `include` menos los de cualquiera de las audiencias
// de `exclude`. Después se aplica la elegibilidad del canal (resolveAudience).
export function composeAudience(
  all: CustomerFacts[],
  include: SegmentFilter,
  exclude: SegmentFilter[],
  now: number
): ComposedAudience {
  const included = matchSegment(all, include, now);
  if (exclude.length === 0) return { matched: included, removedByExclusion: 0 };
  const excludedIds = new Set<string>();
  for (const filter of exclude) {
    for (const c of matchSegment(all, filter, now)) excludedIds.add(c.id);
  }
  const matched = included.filter((c) => !excludedIds.has(c.id));
  return { matched, removedByExclusion: included.length - matched.length };
}
