import { Prisma } from "@prisma/client";
import type { StockUnit } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { applyMovement, isStockEnabled, UNIT_INFO } from "@/lib/stock";

// Stock y pedidos: descuento automático al entregar, devolución y reintentos.
// Server-only.
//
// Reglas:
//  - Un pedido descuenta UNA sola vez. Lo garantiza una marca atómica en el pedido
//    (stockAppliedAt) y, de respaldo, la restricción única (pedido, insumo, tipo)
//    de StockMovement.
//  - Un error de stock NUNCA frena una entrega: se descuenta aparte, después de
//    responder; si falla queda pendiente y se reintenta en la próxima entrega.
//  - La receta que rige es la vigente al momento de descontar; cada movimiento
//    guarda la cantidad real, así el historial no cambia si la receta se edita.
//  - Las ventas pueden dejar un insumo en negativo (un conteo atrasado no debe
//    frenar un pedido): queda como "sin stock" con alerta.

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

export type ApplyResult = "applied" | "already";

// --- Cálculo del consumo de un pedido ---------------------------------------------

export interface ConsumptionData {
  // Receta base de cada producto (cantidad por unidad, en unidad base).
  baseLines: { productId: string; itemId: string; quantity: Prisma.Decimal.Value; appliesTo: string }[];
  // Qué hace cada adicional sobre el stock.
  optionLines: { optionId: string; itemId: string; effect: "ADD" | "REMOVE" | "SPLIT"; quantity: Prisma.Decimal.Value }[];
  // Grupo al que pertenece cada adicional.
  optionGroups: Map<string, string>;
  // Reparto: cantidad (unidad base) que un producto reparte entre las opciones
  // elegidas de un grupo.
  pools: { productId: string; groupId: string; quantity: Prisma.Decimal.Value }[];
}

export interface ConsumptionItem {
  productId: string | null;
  quantity: number;
  optionIds: string[];
}

// Consumo total del pedido por insumo (unidad base), por cada unidad de producto:
//   1. receta base (según el canal del pedido);
//   2. los adicionales elegidos QUITAN insumos de esa receta (REMOVE: "sin cebolla");
//   3. y SUMAN consumo (ADD: "extra cheddar");
//   4. si el producto reparte una cantidad entre las opciones de un grupo (helado),
//      cada gusto elegido recibe su parte en partes iguales (la diferencia de
//      redondeo se la lleva el primero, así el total es exacto).
// Todo se multiplica por las unidades vendidas y se suma entre productos.
export function consumptionFor(
  orderType: string,
  items: ConsumptionItem[],
  data: ConsumptionData
): Map<string, Prisma.Decimal> {
  const totals = new Map<string, Prisma.Decimal>();
  const add = (map: Map<string, Prisma.Decimal>, itemId: string, qty: Prisma.Decimal) =>
    map.set(itemId, (map.get(itemId) ?? D(0)).plus(qty));

  for (const item of items) {
    if (!item.productId) continue;
    const perUnit = new Map<string, Prisma.Decimal>();

    // 1) receta base
    for (const l of data.baseLines) {
      if (l.productId !== item.productId) continue;
      if (l.appliesTo !== "ALWAYS" && l.appliesTo !== orderType) continue;
      add(perUnit, l.itemId, D(l.quantity));
    }

    const chosen = item.optionIds;
    const linesOf = (optionId: string) => data.optionLines.filter((l) => l.optionId === optionId);

    // 2) quitar
    for (const optionId of chosen) {
      for (const l of linesOf(optionId)) if (l.effect === "REMOVE") perUnit.delete(l.itemId);
    }
    // 3) sumar
    for (const optionId of chosen) {
      for (const l of linesOf(optionId)) {
        if (l.effect === "ADD" && D(l.quantity).gt(0)) add(perUnit, l.itemId, D(l.quantity));
      }
    }
    // 4) reparto entre las opciones elegidas de cada grupo
    for (const pool of data.pools) {
      if (pool.productId !== item.productId) continue;
      const inGroup = chosen.filter((id) => data.optionGroups.get(id) === pool.groupId);
      if (inGroup.length === 0) continue;
      const total = D(pool.quantity);
      const share = total.div(inGroup.length).toDecimalPlaces(3, Prisma.Decimal.ROUND_DOWN);
      const remainder = total.minus(share.mul(inGroup.length));
      inGroup.forEach((optionId, idx) => {
        const mine = idx === 0 ? share.plus(remainder) : share;
        for (const l of linesOf(optionId)) if (l.effect === "SPLIT") add(perUnit, l.itemId, mine);
      });
    }

    for (const [itemId, qty] of perUnit) add(totals, itemId, qty.mul(item.quantity));
  }
  return totals;
}

// Descuenta los insumos de un pedido entregado. Idempotente: si ya se descontó
// (o no está entregado) no hace nada.
export async function applyOrderStock(orderId: string, tenantId: string): Promise<ApplyResult> {
  return prisma.$transaction(async (tx) => {
    // Marca atómica: de varios procesos simultáneos, solo uno la consigue.
    const marked = await tx.order.updateMany({
      where: { id: orderId, tenantId, status: "DELIVERED", stockAppliedAt: null },
      data: { stockAppliedAt: new Date() },
    });
    if (marked.count === 0) return "already";

    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        orderType: true,
        items: {
          select: {
            productId: true,
            quantity: true,
            options: { select: { optionId: true } },
          },
        },
      },
    });

    const productIds = [
      ...new Set(order.items.map((i) => i.productId).filter((id): id is string => !!id)),
    ];
    const optionIds = [
      ...new Set(
        order.items.flatMap((i) => i.options.map((o) => o.optionId)).filter((id): id is string => !!id)
      ),
    ];

    const [baseLines, optionLines, optionRows, pools] = await Promise.all([
      productIds.length
        ? tx.recipeLine.findMany({
            where: { tenantId, productId: { in: productIds } },
            select: { productId: true, itemId: true, quantity: true, appliesTo: true },
          })
        : [],
      optionIds.length
        ? tx.optionRecipeLine.findMany({
            where: { tenantId, optionId: { in: optionIds } },
            select: { optionId: true, itemId: true, effect: true, quantity: true },
          })
        : [],
      optionIds.length
        ? tx.modifierOption.findMany({ where: { id: { in: optionIds } }, select: { id: true, groupId: true } })
        : [],
      productIds.length
        ? tx.productModifierGroup.findMany({
            where: { productId: { in: productIds }, splitQuantity: { not: null } },
            select: { productId: true, groupId: true, splitQuantity: true },
          })
        : [],
    ]);

    const totals = consumptionFor(
      order.orderType,
      order.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        optionIds: i.options.map((o) => o.optionId).filter((id): id is string => !!id),
      })),
      {
        baseLines,
        optionLines,
        optionGroups: new Map(optionRows.map((o) => [o.id, o.groupId])),
        pools: pools.map((p) => ({ productId: p.productId, groupId: p.groupId, quantity: p.splitQuantity! })),
      }
    );

    // En orden fijo por insumo: dos pedidos que se entregan a la vez no se
    // bloquean entre sí.
    for (const [itemId, qty] of [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (qty.lte(0)) continue;
      await applyMovement(tx, {
        tenantId,
        itemId,
        type: "SALE",
        deltaBase: qty.negated(),
        allowNegative: true,
        orderId,
      });
    }
    return "applied";
  }, TX_OPTIONS);
}

// Pedidos entregados (con el stock activado) que todavía no descontaron: los que
// quedaron pendientes por un error. Se reintentan de a pocos.
export async function applyPendingStock(tenantId: string, limit = 5): Promise<number> {
  const s = await prisma.settings.findUnique({
    where: { tenantId },
    select: { stockEnabled: true, stockStartedAt: true },
  });
  if (!s?.stockEnabled || !s.stockStartedAt) return 0;

  const pending = await prisma.order.findMany({
    where: {
      tenantId,
      status: "DELIVERED",
      stockAppliedAt: null,
      deliveredAt: { gte: s.stockStartedAt },
    },
    orderBy: { deliveredAt: "asc" },
    take: limit,
    select: { id: true },
  });
  let done = 0;
  for (const o of pending) {
    try {
      if ((await applyOrderStock(o.id, tenantId)) === "applied") done++;
    } catch (err) {
      console.error("Stock: reintento falló para el pedido", o.id, err);
    }
  }
  return done;
}

// Lo que se llama al marcar un pedido como Entregado. Nunca lanza: cualquier
// problema queda en el log y el pedido queda pendiente para el reintento.
export async function applyStockAfterDelivery(orderId: string, tenantId: string): Promise<void> {
  try {
    if (!(await isStockEnabled(tenantId))) return;
    await applyOrderStock(orderId, tenantId);
    // Aprovecha para ponerse al día con pedidos que hayan quedado pendientes.
    await applyPendingStock(tenantId);
  } catch (err) {
    console.error("Stock: no se pudo descontar el pedido", orderId, err);
  }
}

// --- Devolver el stock de un pedido ---------------------------------------------

export type RevertErrorCode = "NOT_FOUND" | "NOT_APPLIED" | "ALREADY_REVERSED";

export class StockRevertError extends Error {
  constructor(public code: RevertErrorCode) {
    super(code);
  }
}

// Suma de nuevo al stock lo que descontó el pedido, con un motivo. NO cambia el
// estado del pedido ni la facturación. Se puede hacer una sola vez por pedido.
export async function revertOrderStock(
  orderId: string,
  tenantId: string,
  reason: string,
  userName: string | null
): Promise<{ items: number }> {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, tenantId },
      select: { stockAppliedAt: true, stockReversedAt: true },
    });
    if (!order) throw new StockRevertError("NOT_FOUND");
    if (!order.stockAppliedAt) throw new StockRevertError("NOT_APPLIED");

    const marked = await tx.order.updateMany({
      where: { id: orderId, tenantId, stockAppliedAt: { not: null }, stockReversedAt: null },
      data: { stockReversedAt: new Date() },
    });
    if (marked.count === 0) throw new StockRevertError("ALREADY_REVERSED");

    const sales = await tx.stockMovement.findMany({
      where: { orderId, tenantId, type: "SALE" },
      orderBy: { itemId: "asc" },
      select: { itemId: true, delta: true },
    });
    for (const m of sales) {
      await applyMovement(tx, {
        tenantId,
        itemId: m.itemId,
        type: "REVERSAL",
        deltaBase: D(m.delta).negated(),
        allowNegative: true,
        orderId,
        note: reason,
        userName,
      });
    }
    return { items: sales.length };
  }, TX_OPTIONS);
}

// --- Costo de una receta ------------------------------------------------------

export interface CostLine {
  quantity: Prisma.Decimal.Value; // unidad base
  item: { unit: StockUnit; lastCost: number | null };
}

// Costo estimado de UNA unidad del producto, con el último costo de cada insumo.
// `missing` = cuántos insumos de la receta todavía no tienen costo cargado.
export function recipeCost(lines: CostLine[]): { cost: number; missing: number } {
  let total = D(0);
  let missing = 0;
  for (const l of lines) {
    if (l.item.lastCost == null) {
      missing++;
      continue;
    }
    total = total.plus(D(l.quantity).div(UNIT_INFO[l.item.unit].factor).mul(l.item.lastCost));
  }
  return { cost: total.toDecimalPlaces(2).toNumber(), missing };
}
