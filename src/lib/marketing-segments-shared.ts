import type { ConsentChannel } from "@/lib/marketing-shared";

// Audiencias de Blend Marketing: tipos, textos y audiencias sugeridas. Sin imports de
// server: se usa desde la pantalla del local y desde el motor.
//
// Reglas de datos (valen para todos los filtros):
//  - Un pedido "completado" es un pedido ENTREGADO. Los pendientes, en curso y cancelados no
//    cuentan para ninguna cuenta.
//  - La fecha de un pedido es cuando se entregó (o, si es un pedido viejo sin esa fecha,
//    cuando se creó).
//  - "Hace N días" es N períodos de 24 horas contados hacia atrás desde ahora.
//  - El gasto es lo que pagó el cliente en cada pedido completado (con envío y descuentos).
//  - Un cliente sin pedidos completados cuenta 0 pedidos y $0, no tiene "último pedido" ni
//    ticket promedio, y por eso nunca entra en filtros de recencia ni de ticket.

export type CountOp = "gte" | "lte" | "eq";
export type OrderTypeFilter = "PICKUP" | "DELIVERY";

export type Condition =
  // Último pedido completado: "olderThan" = hace MÁS de N días (inactivo); "withinLast" =
  // dentro de los últimos N días.
  | { type: "lastOrder"; when: "olderThan" | "withinLast"; days: number }
  // Cantidad de pedidos completados; con `days`, solo los de los últimos N días.
  | { type: "ordersCount"; op: CountOp; value: number; days?: number }
  // Gasto acumulado; con `days`, solo el de los últimos N días.
  | { type: "totalSpent"; op: "gte" | "lte"; value: number; days?: number }
  // Gasto total / cantidad de pedidos completados.
  | { type: "avgTicket"; op: "gte" | "lte"; value: number }
  // El X% que más gastó entre quienes compraron alguna vez en este local.
  | { type: "spendTop"; percent: number }
  // Compró (o nunca compró) alguno de estos productos / de esta categoría.
  | { type: "boughtProduct"; bought: boolean; productIds: string[] }
  | { type: "boughtCategory"; bought: boolean; categoryIds: string[] }
  // Hizo algún pedido completado con este canal (retiro o envío).
  | { type: "orderType"; orderType: OrderTypeFilter }
  // Alguna vez usó (o nunca usó) un cupón en un pedido completado.
  | { type: "usedCoupon"; used: boolean };

export type ConditionType = Condition["type"];

export interface SegmentFilter {
  // "all" = cumple TODAS las condiciones (Y); "any" = cumple ALGUNA (O). Sin condiciones =
  // todos los clientes.
  match: "all" | "any";
  conditions: Condition[];
}

export const MAX_CONDITIONS = 12;
export const MAX_DAYS = 3650;
export const MAX_IDS = 50;

export const CONDITION_LABELS: Record<ConditionType, string> = {
  lastOrder: "Último pedido",
  ordersCount: "Cantidad de pedidos",
  totalSpent: "Gasto acumulado",
  avgTicket: "Ticket promedio",
  spendTop: "Clientes de mayor gasto",
  boughtProduct: "Productos comprados",
  boughtCategory: "Categorías compradas",
  orderType: "Canal del pedido",
  usedCoupon: "Uso de cupones",
};

export const CONDITION_TYPES = Object.keys(CONDITION_LABELS) as ConditionType[];

// Condición nueva con valores razonables para empezar a editar.
export function newCondition(type: ConditionType): Condition {
  switch (type) {
    case "lastOrder":
      return { type, when: "olderThan", days: 30 };
    case "ordersCount":
      return { type, op: "gte", value: 3, days: 30 };
    case "totalSpent":
      return { type, op: "gte", value: 20000 };
    case "avgTicket":
      return { type, op: "gte", value: 8000 };
    case "spendTop":
      return { type, percent: 10 };
    case "boughtProduct":
      return { type, bought: true, productIds: [] };
    case "boughtCategory":
      return { type, bought: true, categoryIds: [] };
    case "orderType":
      return { type, orderType: "DELIVERY" };
    case "usedCoupon":
      return { type, used: false };
  }
}

// --- Texto en castellano de un filtro -------------------------------------------------

export interface NameLookup {
  products?: Record<string, string>;
  categories?: Record<string, string>;
}

const OP_TEXT: Record<CountOp, string> = { gte: "al menos", lte: "como mucho", eq: "exactamente" };

function money(n: number): string {
  return "$" + Math.round(n).toLocaleString("es-AR");
}

function list(ids: string[], names: Record<string, string> | undefined): string {
  const shown = ids.map((id) => names?.[id] ?? "(ya no existe)");
  return shown.length <= 3 ? shown.join(", ") : `${shown.slice(0, 3).join(", ")} y ${shown.length - 3} más`;
}

export function describeCondition(c: Condition, names: NameLookup = {}): string {
  switch (c.type) {
    case "lastOrder":
      return c.when === "olderThan"
        ? `Su último pedido fue hace más de ${c.days} días`
        : `Pidió en los últimos ${c.days} días`;
    case "ordersCount":
      return `Hizo ${OP_TEXT[c.op]} ${c.value} ${c.value === 1 ? "pedido" : "pedidos"} ${
        c.days ? `en los últimos ${c.days} días` : "en total"
      }`;
    case "totalSpent":
      return `Gastó ${c.op === "gte" ? "al menos" : "como mucho"} ${money(c.value)} ${
        c.days ? `en los últimos ${c.days} días` : "en total"
      }`;
    case "avgTicket":
      return `Su ticket promedio es ${c.op === "gte" ? "de al menos" : "de como mucho"} ${money(c.value)}`;
    case "spendTop":
      return `Está entre el ${c.percent}% que más gastó`;
    case "boughtProduct":
      return `${c.bought ? "Compró" : "Nunca compró"} ${list(c.productIds, names.products) || "(sin elegir)"}`;
    case "boughtCategory":
      return `${c.bought ? "Compró" : "Nunca compró"} en ${list(c.categoryIds, names.categories) || "(sin elegir)"}`;
    case "orderType":
      return c.orderType === "DELIVERY" ? "Alguna vez pidió con envío" : "Alguna vez pidió para retirar";
    case "usedCoupon":
      return c.used ? "Alguna vez usó un cupón" : "Nunca usó un cupón";
  }
}

export function describeFilter(f: SegmentFilter, names: NameLookup = {}): string {
  if (f.conditions.length === 0) return "Todos los clientes";
  const joiner = f.match === "all" ? " y " : " o ";
  return f.conditions.map((c) => describeCondition(c, names)).join(joiner);
}

// --- Audiencias sugeridas --------------------------------------------------------------

export interface PresetDef {
  key: string;
  name: string;
  description: string;
  filter: SegmentFilter;
}

// No se guardan en la base: son puntos de partida. "Usar como base" crea una audiencia propia
// que el local puede editar. Cumpleaños no está: Blend no pide la fecha de nacimiento.
export const PRESETS: PresetDef[] = [
  {
    key: "inactive-30",
    name: "Inactivos hace 30 días",
    description: "Compraron alguna vez, pero su último pedido fue hace más de 30 días.",
    filter: { match: "all", conditions: [{ type: "lastOrder", when: "olderThan", days: 30 }] },
  },
  {
    key: "first-purchase",
    name: "Primera compra",
    description: "Hicieron un solo pedido y fue en los últimos 30 días: todavía no volvieron.",
    filter: {
      match: "all",
      conditions: [
        { type: "ordersCount", op: "eq", value: 1 },
        { type: "lastOrder", when: "withinLast", days: 30 },
      ],
    },
  },
  {
    key: "frequent",
    name: "Clientes frecuentes",
    description: "Hicieron 3 pedidos o más en los últimos 30 días.",
    filter: { match: "all", conditions: [{ type: "ordersCount", op: "gte", value: 3, days: 30 }] },
  },
  {
    key: "high-value",
    name: "Alto valor",
    description: "El 10% de clientes que más gastó en tu local (podés cambiar el porcentaje).",
    filter: { match: "all", conditions: [{ type: "spendTop", percent: 10 }] },
  },
];

// --- Elegibilidad por canal --------------------------------------------------------------

// Por qué un cliente que cumple los filtros NO puede recibir promociones por un canal.
export type ExclusionReason =
  | "revoked"
  | "no_consent"
  | "no_email"
  | "invalid_email"
  | "invalid_phone"
  // Ya recibió otra campaña hace poco (regla de frecuencia).
  | "recent_campaign";

export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  revoked: "Pidió la baja",
  no_consent: "No aceptó recibir promociones por este canal",
  no_email: "No tiene email cargado",
  invalid_email: "Su email no parece válido",
  invalid_phone: "Su teléfono no sirve para WhatsApp",
  recent_campaign: "Ya recibió otra campaña hace poco",
};

// --- DTOs ---------------------------------------------------------------------------------

export interface PreviewCustomerDTO {
  id: string;
  name: string;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt: string | null;
  // null = no se pidió un canal. Con canal: puede recibir promociones o no (y por qué).
  eligible: boolean | null;
  reason: ExclusionReason | null;
}

export interface SegmentCountsDTO {
  totalCustomers: number;
  // Cumplen los filtros.
  matched: number;
  // null si no se eligió canal.
  channel: ConsentChannel | null;
  eligible: number | null;
  excluded: Partial<Record<ExclusionReason, number>>;
}

export interface PreviewDTO extends SegmentCountsDTO {
  // Los primeros clientes que cumplen (el más reciente primero), con un tope.
  customers: PreviewCustomerDTO[];
  limit: number;
}

export interface SegmentDTO {
  id: string;
  name: string;
  description: string | null;
  // null si lo guardado ya no se puede leer: no se calcula ni se puede usar.
  filter: SegmentFilter | null;
  matched: number | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface PresetDTO {
  key: string;
  name: string;
  description: string;
  filter: SegmentFilter;
  matched: number;
}

export interface CatalogOptionsDTO {
  products: { id: string; name: string }[];
  categories: { id: string; name: string }[];
}

export interface SegmentsListDTO {
  totalCustomers: number;
  segments: SegmentDTO[];
  presets: PresetDTO[];
  catalog: CatalogOptionsDTO;
}
