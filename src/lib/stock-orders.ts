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
        items: { select: { productId: true, quantity: true } },
      },
    });

    const productIds = [
      ...new Set(order.items.map((i) => i.productId).filter((id): id is string => !!id)),
    ];
    const lines = productIds.length
      ? await tx.recipeLine.findMany({
          where: {
            tenantId,
            productId: { in: productIds },
            // La línea aplica siempre, o solo al canal de este pedido.
            appliesTo: { in: ["ALWAYS", order.orderType] },
          },
          select: { productId: true, itemId: true, quantity: true },
        })
      : [];

    // Consumo total por insumo: receta × unidades vendidas, sumado entre productos.
    const totals = new Map<string, Prisma.Decimal>();
    for (const item of order.items) {
      if (!item.productId) continue;
      for (const line of lines) {
        if (line.productId !== item.productId) continue;
        const use = D(line.quantity).mul(item.quantity);
        totals.set(line.itemId, (totals.get(line.itemId) ?? D(0)).plus(use));
      }
    }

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
