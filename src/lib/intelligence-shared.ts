// Tipos y textos de Blend Intelligence V1 que usan el motor (server) y la pantalla
// (cliente). Sin imports de server.
//
// Principio de V1: reglas y fórmulas simples, explicables y basadas en datos reales.
// Cada mensaje dice qué pasó, por qué importa y qué conviene revisar, y deja a la
// vista los datos de los que sale y el período usado.

export type IntelligenceTab = "resumen" | "alertas" | "compra" | "rentabilidad" | "ventas";

export type InsightKind = "stock" | "costs" | "waste" | "sales" | "purchase" | "profit";

export type InsightSeverity = "high" | "medium" | "info";

// "fact" = dato real (lo que hay en stock, lo que se vendió); "estimate" = cuenta
// hecha sobre el historial (compra sugerida). Nunca se mezclan en el mismo mensaje
// sin decirlo.
export type InsightCertainty = "fact" | "estimate";

export interface InsightDTO {
  id: string;
  kind: InsightKind;
  severity: InsightSeverity;
  certainty: InsightCertainty;
  // Una línea: qué pasó.
  title: string;
  // Por qué importa.
  why: string;
  // Qué conviene revisar.
  check: string;
  // Los datos que originan el mensaje, listos para mostrar.
  basis: string[];
  // Pestaña donde está el dato de origen y, si hay, la fila a resaltar.
  tab: IntelligenceTab;
  ref: string | null;
}

// Período usado en un cálculo (se muestra siempre junto al resultado).
export interface PeriodDTO {
  from: string;
  to: string;
  days: number;
}

export interface PurchaseRowDTO {
  itemId: string;
  name: string;
  unitText: string;
  // Todo en unidad de control (kg, l, u.).
  stock: number;
  expected: number;
  safety: number;
  suggested: number;
  // Días que alcanza el stock actual al ritmo reciente (null si no se consume).
  coverageDays: number | null;
  // Insumo sin mínimo cargado: la cuenta no tiene stock de seguridad.
  noSafety: boolean;
  status: "BUY" | "OK";
}

export interface PurchaseDTO {
  // null = no hay historial suficiente (ver `reason`).
  period: PeriodDTO | null;
  horizonDays: number;
  reason: string | null;
  rows: PurchaseRowDTO[];
}

export type ProfitFlag = "HIGH_FOOD_COST" | "POPULAR_LOW_MARGIN" | "INCOMPLETE_COST";

export interface ProfitRowDTO {
  productId: string;
  name: string;
  price: number;
  // null = costo incompleto (falta el costo de algún insumo de la receta).
  cost: number | null;
  foodCost: number | null;
  margin: number | null;
  units: number;
  revenue: number;
  flags: ProfitFlag[];
  // Insumos de la receta sin costo cargado (para completar el dato).
  missingCosts: string[];
}

export interface ProfitabilityDTO {
  period: PeriodDTO | null;
  reason: string | null;
  rows: ProfitRowDTO[];
  // Productos activos sin receta: no se pueden analizar.
  withoutRecipe: number;
  // Hay insumos que solo aplican a envío o a retiro: su costo se reparte según
  // cuánto se vendió por cada canal.
  channelWeighted: boolean;
  foodCostHigh: number;
}

export interface WeekdayDTO {
  // 0 = domingo ... 6 = sábado (hora de Argentina).
  day: number;
  label: string;
  orders: number;
  revenue: number;
}

export interface ProductSalesDTO {
  productId: string | null;
  name: string;
  units: number;
  prevUnits: number;
  revenue: number;
  // Variación de unidades contra el período anterior (null si no hay base).
  change: number | null;
}

export interface SalesDTO {
  period: PeriodDTO | null;
  reason: string | null;
  orders: number;
  revenue: number;
  prevOrders: number;
  prevRevenue: number;
  weekdays: WeekdayDTO[];
  hours: { hour: number; orders: number }[];
  busiestBlock: { fromHour: number; toHour: number; orders: number } | null;
  products: ProductSalesDTO[];
}

export interface IntelligenceDTO {
  generatedAt: string;
  stockEnabled: boolean;
  // Los 3 a 5 mensajes más importantes (pestaña Resumen).
  priorities: InsightDTO[];
  // Todos los mensajes, del más al menos importante. Cada pestaña muestra los
  // suyos (`tab`); los de Resumen son una selección de estos.
  insights: InsightDTO[];
  purchase: PurchaseDTO;
  profitability: ProfitabilityDTO;
  sales: SalesDTO;
}

export const TAB_LABELS: Record<IntelligenceTab, string> = {
  resumen: "Resumen",
  alertas: "Alertas",
  compra: "Compra sugerida",
  rentabilidad: "Rentabilidad",
  ventas: "Ventas",
};

export const KIND_LABELS: Record<InsightKind, string> = {
  stock: "Stock",
  costs: "Costos",
  waste: "Merma",
  sales: "Ventas",
  purchase: "Compra",
  profit: "Rentabilidad",
};
