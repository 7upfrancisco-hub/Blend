import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma, StockUnit } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getUserName, requireTenantId } from "@/lib/tenant";
import {
  applyMovement,
  fromBase,
  InsufficientStockError,
  lockItem,
  sameFamily,
  stockGate,
  toBase,
  unitText,
  STOCK_UNITS,
  WASTE_REASONS,
  UNIT_INFO,
  type StockMovementDTO,
} from "@/lib/stock";

export const dynamic = "force-dynamic";

const AR_OFFSET = "-03:00";
const MAX_LIMIT = 300;

// Historial de movimientos, del más nuevo al más viejo. Filtros: ?itemId, ?type,
// ?from y ?to (YYYY-MM-DD, hora de Argentina, "to" inclusive), ?limit.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const q = new URL(request.url).searchParams;
  const where: Prisma.StockMovementWhereInput = { tenantId };
  const itemId = q.get("itemId");
  if (itemId) where.itemId = itemId;
  const type = q.get("type");
  if (type && ["ENTRY", "SALE", "WASTE", "INTERNAL", "ADJUSTMENT", "REVERSAL"].includes(type)) {
    where.type = type as Prisma.StockMovementWhereInput["type"];
  }
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = q.get("from");
  const to = q.get("to");
  const range: { gte?: Date; lt?: Date } = {};
  if (from && day.test(from)) range.gte = new Date(`${from}T00:00:00${AR_OFFSET}`);
  if (to && day.test(to)) {
    const end = new Date(`${to}T00:00:00${AR_OFFSET}`);
    end.setUTCDate(end.getUTCDate() + 1);
    range.lt = end;
  }
  if (range.gte || range.lt) where.occurredAt = range;

  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(q.get("limit")) || 150));
  const rows = await prisma.stockMovement.findMany({
    where,
    orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    take: limit,
    include: { item: { select: { name: true, unit: true, unitLabel: true } } },
  });

  // Número de los pedidos que originaron ventas/devoluciones.
  const orderIds = [...new Set(rows.map((m) => m.orderId).filter((id): id is string => !!id))];
  const orders = orderIds.length
    ? await prisma.order.findMany({
        where: { id: { in: orderIds }, tenantId },
        select: { id: true, number: true },
      })
    : [];
  const numberById = new Map(orders.map((o) => [o.id, o.number]));

  const dtos: StockMovementDTO[] = rows.map((m) => ({
    id: m.id,
    itemId: m.itemId,
    itemName: m.item.name,
    unitText: unitText(m.item.unit, m.item.unitLabel),
    type: m.type,
    delta: fromBase(m.delta, m.item.unit),
    balanceAfter: fromBase(m.balanceAfter, m.item.unit),
    unitCost: m.unitCost,
    supplier: m.supplier,
    reason: m.reason,
    note: m.note,
    userName: m.userName,
    orderId: m.orderId,
    orderNumber: m.orderId ? numberById.get(m.orderId) ?? null : null,
    occurredAt: m.occurredAt.toISOString(),
  }));
  return NextResponse.json(dtos);
}

const createSchema = z.object({
  itemId: z.string().min(1),
  // Las ventas y sus reversiones las carga solo el sistema.
  type: z.enum(["ENTRY", "WASTE", "INTERNAL", "ADJUSTMENT"]),
  // Entradas, mermas y consumo interno: cuánto. Ajuste: cuánto HAY (conteo físico).
  quantity: z.number().min(0, "La cantidad no puede ser negativa.").max(1_000_000, "La cantidad es demasiado grande."),
  // Unidad en que se escribió la cantidad (de la misma familia que el insumo).
  unit: z.enum(STOCK_UNITS as [string, ...string[]]).optional(),
  // Entradas: costo por la unidad indicada arriba.
  unitCost: z.number().min(0).max(100_000_000).optional(),
  supplier: z.string().trim().max(80, "El proveedor es demasiado largo.").optional(),
  reason: z.enum(WASTE_REASONS).optional(),
  note: z.string().trim().max(200, "La observación es demasiado larga (máximo 200 caracteres).").optional(),
  // Fecha del hecho; por defecto, ahora.
  occurredAt: z.string().datetime({ offset: true }).optional(),
});

export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const b = parsed.data;

  const item = await prisma.stockItem.findFirst({
    where: { id: b.itemId, tenantId },
    select: { id: true, name: true, unit: true, unitLabel: true },
  });
  if (!item) {
    return NextResponse.json({ error: "El insumo no existe." }, { status: 404 });
  }

  const entered = (b.unit as StockUnit | undefined) ?? item.unit;
  if (!sameFamily(entered, item.unit)) {
    return NextResponse.json(
      { error: `"${item.name}" se controla en ${unitText(item.unit, item.unitLabel)}: usá una unidad del mismo tipo.` },
      { status: 400 }
    );
  }
  if (b.type !== "ADJUSTMENT" && b.quantity <= 0) {
    return NextResponse.json({ error: "Ingresá una cantidad mayor a cero." }, { status: 400 });
  }

  let occurredAt: Date | undefined;
  if (b.occurredAt) {
    occurredAt = new Date(b.occurredAt);
    if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000) {
      return NextResponse.json({ error: "La fecha no puede ser futura." }, { status: 400 });
    }
  }

  // El costo se guarda por la unidad de control del insumo, aunque se haya
  // cargado en otra (por ejemplo $12 por gramo -> $12.000 por kg).
  const unitCost =
    b.type === "ENTRY" && b.unitCost !== undefined
      ? (b.unitCost * UNIT_INFO[item.unit].factor) / UNIT_INFO[entered].factor
      : null;

  const qtyBase = toBase(b.quantity, entered);
  const userName = getUserName(request);
  const common = {
    tenantId,
    itemId: item.id,
    type: b.type,
    reason: b.type === "WASTE" ? b.reason ?? "OTHER" : null,
    note: b.note,
    userName,
    occurredAt,
  };

  try {
    const result = await prisma.$transaction(async (tx) => {
      if (b.type === "ADJUSTMENT") {
        // Conteo físico: la diferencia se calcula contra lo que hay AHORA.
        const current = await lockItem(tx, tenantId, item.id);
        if (!current) throw new Error("El insumo no existe.");
        const deltaBase = qtyBase.minus(current.quantity);
        if (deltaBase.isZero()) return null;
        return applyMovement(tx, { ...common, deltaBase, allowNegative: true });
      }
      if (b.type === "ENTRY") {
        const moved = await applyMovement(tx, {
          ...common,
          deltaBase: qtyBase,
          unitCost,
          supplier: b.supplier,
        });
        // La compra actualiza el costo vigente del insumo.
        if (unitCost !== null) {
          await tx.stockItem.update({ where: { id: item.id }, data: { lastCost: unitCost } });
        }
        return moved;
      }
      // Merma / consumo interno: restan y no pueden dejar el stock bajo cero.
      return applyMovement(tx, { ...common, deltaBase: qtyBase.negated() });
    });

    if (result === null) {
      return NextResponse.json(
        { error: "El conteo coincide con el stock actual: no hay nada que ajustar." },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { ok: true, balanceAfter: fromBase(result.balanceAfter, item.unit) },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json(
        {
          error: `No hay suficiente stock de "${item.name}". Si el conteo real es otro, corregilo con un ajuste.`,
        },
        { status: 400 }
      );
    }
    throw err;
  }
}
