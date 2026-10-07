import { Prisma } from "@prisma/client";
import type { RecipeScope, StockMovementType, StockUnit } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Stock: insumos y sus movimientos. Server-only.
//
// Las cantidades se guardan SIEMPRE en la unidad base de su familia (gramos,
// mililitros o unidades) como Decimal exacto, así sumar y restar no acumula
// errores de redondeo. La unidad de control (kg, l, "feta"...) es solo cómo se
// muestra y se carga.

export type UnitFamily = "MASS" | "VOLUME" | "COUNT";

export const UNIT_INFO: Record<
  StockUnit,
  { family: UnitFamily; factor: number; label: string }
> = {
  G: { family: "MASS", factor: 1, label: "g" },
  KG: { family: "MASS", factor: 1000, label: "kg" },
  ML: { family: "VOLUME", factor: 1, label: "ml" },
  L: { family: "VOLUME", factor: 1000, label: "l" },
  UNIT: { family: "COUNT", factor: 1, label: "u." },
};

export const STOCK_UNITS = Object.keys(UNIT_INFO) as StockUnit[];

// Motivos de una merma.
export const WASTE_REASONS = ["EXPIRED", "BURNED", "BROKEN", "WASTED", "OTHER"] as const;

export function sameFamily(a: StockUnit, b: StockUnit): boolean {
  return UNIT_INFO[a].family === UNIT_INFO[b].family;
}

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

// Cantidad en la unidad indicada -> unidad base (3 decimales).
export function toBase(qty: number, unit: StockUnit): Prisma.Decimal {
  return D(qty).mul(UNIT_INFO[unit].factor).toDecimalPlaces(3);
}

// Unidad base -> unidad de control, para mostrar.
export function fromBase(base: Prisma.Decimal.Value, unit: StockUnit): number {
  return D(base).div(UNIT_INFO[unit].factor).toDecimalPlaces(3).toNumber();
}

export function unitText(unit: StockUnit, unitLabel: string | null): string {
  return unit === "UNIT" ? unitLabel?.trim() || UNIT_INFO.UNIT.label : UNIT_INFO[unit].label;
}

// --- Estado de un insumo -----------------------------------------------------

export type StockStatus = "OK" | "LOW" | "OUT";

// Sin stock cuando no queda nada; bajo cuando llegó al mínimo (si tiene uno).
export function stockStatus(
  quantity: Prisma.Decimal.Value,
  minQuantity: Prisma.Decimal.Value
): StockStatus {
  const q = D(quantity);
  if (q.lte(0)) return "OUT";
  const min = D(minQuantity);
  if (min.gt(0) && q.lte(min)) return "LOW";
  return "OK";
}

// --- DTOs --------------------------------------------------------------------

export interface StockItemDTO {
  id: string;
  name: string;
  unit: StockUnit;
  unitLabel: string | null;
  // Texto de la unidad para mostrar ("kg", "l", "feta"...).
  unitText: string;
  // Ya en la unidad de control.
  quantity: number;
  minQuantity: number;
  status: StockStatus;
  lastCost: number | null;
  active: boolean;
  hasMovements: boolean;
  // En cuántas recetas se usa (un insumo con recetas no se puede borrar).
  recipeCount: number;
}

export const itemSelect = {
  id: true,
  name: true,
  unit: true,
  unitLabel: true,
  quantity: true,
  minQuantity: true,
  lastCost: true,
  active: true,
  _count: { select: { movements: true, recipeLines: true } },
} satisfies Prisma.StockItemSelect;

type ItemWithCount = Prisma.StockItemGetPayload<{ select: typeof itemSelect }>;

export function toItemDTO(i: ItemWithCount): StockItemDTO {
  return {
    id: i.id,
    name: i.name,
    unit: i.unit,
    unitLabel: i.unitLabel,
    unitText: unitText(i.unit, i.unitLabel),
    quantity: fromBase(i.quantity, i.unit),
    minQuantity: fromBase(i.minQuantity, i.unit),
    status: stockStatus(i.quantity, i.minQuantity),
    lastCost: i.lastCost,
    active: i.active,
    hasMovements: i._count.movements > 0,
    recipeCount: i._count.recipeLines,
  };
}

export interface StockMovementDTO {
  id: string;
  itemId: string;
  itemName: string;
  unitText: string;
  type: StockMovementType;
  // En la unidad de control; positivo suma, negativo resta.
  delta: number;
  balanceAfter: number;
  unitCost: number | null;
  supplier: string | null;
  reason: string | null;
  note: string | null;
  userName: string | null;
  orderId: string | null;
  // Número del pedido (ventas y devoluciones).
  orderNumber: number | null;
  occurredAt: string;
}

// --- El único punto por el que cambia el stock --------------------------------

export class InsufficientStockError extends Error {}

export interface MovementInput {
  tenantId: string;
  itemId: string;
  type: StockMovementType;
  // Variación en unidad base (positiva suma, negativa resta).
  deltaBase: Prisma.Decimal;
  // Salidas manuales no pueden dejar el stock bajo cero; las ventas sí (un conteo
  // atrasado no debe frenar un pedido: queda negativo y alerta).
  allowNegative?: boolean;
  unitCost?: number | null;
  supplier?: string | null;
  reason?: string | null;
  note?: string | null;
  userName?: string | null;
  orderId?: string | null;
  occurredAt?: Date;
}

// Suma/resta al insumo y deja el movimiento en el historial, dentro de la misma
// transacción. El UPDATE es atómico sobre la fila del insumo: dos movimientos
// simultáneos se turnan y el saldo nunca se pisa.
export async function applyMovement(
  tx: Prisma.TransactionClient,
  m: MovementInput
): Promise<{ balanceAfter: Prisma.Decimal }> {
  const delta = m.deltaBase.toString();
  const guard = m.allowNegative
    ? Prisma.empty
    : Prisma.sql`AND ("quantity" + ${delta}::numeric) >= 0`;
  const rows = await tx.$queryRaw<
    {
      quantity: Prisma.Decimal;
      minQuantity: Prisma.Decimal;
      name: string;
      unit: StockUnit;
      unitLabel: string | null;
      lastAlert: string | null;
    }[]
  >`
    UPDATE "StockItem"
    SET "quantity" = "quantity" + ${delta}::numeric, "updatedAt" = now()
    WHERE "id" = ${m.itemId} AND "tenantId" = ${m.tenantId} ${guard}
    RETURNING "quantity", "minQuantity", "name", "unit", "unitLabel", "lastAlert"`;
  if (!rows[0]) throw new InsufficientStockError();
  const row = rows[0];
  const balanceAfter = D(row.quantity);

  await tx.stockMovement.create({
    data: {
      tenantId: m.tenantId,
      itemId: m.itemId,
      type: m.type,
      delta: m.deltaBase,
      balanceAfter,
      unitCost: m.unitCost ?? null,
      supplier: m.supplier || null,
      reason: m.reason || null,
      note: m.note || null,
      userName: m.userName || null,
      orderId: m.orderId ?? null,
      ...(m.occurredAt ? { occurredAt: m.occurredAt } : {}),
    },
  });

  await syncAlert(tx, m.tenantId, m.itemId, row, balanceAfter, m.deltaBase.isNegative());
  return { balanceAfter };
}

// --- Alertas de stock bajo -------------------------------------------------------
//
// Cuando una SALIDA deja un insumo bajo o sin stock, el local recibe un aviso en su
// campanita ("Stock bajo: Carne..."). Se avisa una sola vez por caída: mientras
// siga igual de bajo no se repite, y al recuperarse (una entrada) se vuelve a armar.

const ALERT_RANK: Record<string, number> = { OK: 0, LOW: 1, OUT: 2 };

async function syncAlert(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string,
  row: { minQuantity: Prisma.Decimal; name: string; unit: StockUnit; unitLabel: string | null; lastAlert: string | null },
  balanceAfter: Prisma.Decimal,
  isOutflow: boolean
): Promise<void> {
  const status = stockStatus(balanceAfter, row.minQuantity);
  const last = row.lastAlert ?? "OK";
  if (status === last) return;

  const worse = ALERT_RANK[status] > ALERT_RANK[last];
  if (isOutflow && worse) {
    const text = unitText(row.unit, row.unitLabel);
    const qty = fromBase(balanceAfter, row.unit).toLocaleString("es-AR", { maximumFractionDigits: 3 });
    const min = fromBase(row.minQuantity, row.unit).toLocaleString("es-AR", { maximumFractionDigits: 3 });
    const body =
      status === "OUT"
        ? `Sin stock: ${row.name}. Hay que reponerlo.`
        : `Stock bajo: ${row.name}. Quedan ${qty} ${text} (mínimo ${min} ${text}).`;
    await tx.announcement.create({ data: { tenantId, body, auto: true } });
  }
  // Sincroniza el estado avisado (sin avisar cuando solo mejora).
  await tx.stockItem.update({
    where: { id: itemId },
    data: { lastAlert: status === "OK" ? null : status },
  });
}

// Bloquea la fila del insumo hasta el final de la transacción y devuelve su
// existencia actual: lo necesita el ajuste por conteo físico, que calcula la
// diferencia contra lo que HAY en ese momento.
export async function lockItem(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string
): Promise<{ quantity: Prisma.Decimal; unit: StockUnit; unitLabel: string | null } | null> {
  const rows = await tx.$queryRaw<
    { quantity: Prisma.Decimal; unit: StockUnit; unitLabel: string | null }[]
  >`SELECT "quantity", "unit", "unitLabel" FROM "StockItem"
    WHERE "id" = ${itemId} AND "tenantId" = ${tenantId} FOR UPDATE`;
  const r = rows[0];
  return r ? { quantity: D(r.quantity), unit: r.unit, unitLabel: r.unitLabel } : null;
}

// --- Módulo activado / resumen -------------------------------------------------

export async function isStockEnabled(tenantId: string): Promise<boolean> {
  const s = await prisma.settings.findUnique({
    where: { tenantId },
    select: { stockEnabled: true },
  });
  return !!s?.stockEnabled;
}

// Las rutas de stock (salvo activar y el resumen) solo responden si el local
// prendió el módulo. Responde 409 y no 403: el cliente de la API trata cualquier
// 403 como "local desactivado" y manda al login.
export async function stockGate(tenantId: string): Promise<NextResponse | null> {
  if (await isStockEnabled(tenantId)) return null;
  return NextResponse.json(
    { error: "El control de stock no está activado en este local." },
    { status: 409 }
  );
}

// --- Recetas (DTOs) -----------------------------------------------------------

export interface RecipeSummaryDTO {
  productId: string;
  name: string;
  categoryName: string;
  available: boolean;
  // Precio de venta vigente (con descuento si lo tiene).
  price: number;
  // Insumos de la receta base y grupos donde reparte una cantidad entre las
  // opciones elegidas (p. ej. 1 kg de helado entre sus gustos).
  lines: number;
  splits: number;
  // Costo estimado de una unidad (null si no tiene receta).
  cost: number | null;
  // Insumos de la receta que todavía no tienen costo cargado.
  missingCost: number;
}

export interface RecipeLineDTO {
  itemId: string;
  itemName: string;
  unit: StockUnit;
  unitText: string;
  // En la unidad de control del insumo.
  quantity: number;
  appliesTo: RecipeScope;
}

export interface RecipeDTO {
  productId: string;
  name: string;
  price: number;
  lines: RecipeLineDTO[];
  // Grupos de adicionales de este producto (para configurar el reparto).
  groups: RecipeGroupDTO[];
  cost: number | null;
  missingCost: number;
}

// --- Adicionales y reparto (DTOs) -----------------------------------------------

export type OptionEffectDTO = "ADD" | "REMOVE" | "SPLIT";

export interface OptionLineDTO {
  itemId: string;
  itemName: string;
  unit: StockUnit;
  unitText: string;
  effect: OptionEffectDTO;
  // En la unidad de control del insumo; solo tiene sentido en ADD (0 en el resto).
  quantity: number;
}

export interface OptionStockDTO {
  optionId: string;
  title: string;
  active: boolean;
  lines: OptionLineDTO[];
}

export interface OptionGroupStockDTO {
  groupId: string;
  groupName: string;
  type: "SINGLE" | "MULTIPLE" | "REMOVE";
  active: boolean;
  options: OptionStockDTO[];
}

// Reparto de un producto en un grupo de adicionales (p. ej. 1 kg entre los gustos).
export interface RecipeGroupDTO {
  groupId: string;
  groupName: string;
  // Cantidad que se reparte, en splitUnit; null = no reparte.
  splitQuantity: number | null;
  splitUnit: StockUnit | null;
}
