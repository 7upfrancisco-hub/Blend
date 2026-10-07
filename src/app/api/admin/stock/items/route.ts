import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { StockUnit } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getUserName, requireTenantId } from "@/lib/tenant";
import {
  applyMovement,
  itemSelect,
  stockGate,
  toBase,
  toItemDTO,
  STOCK_UNITS,
} from "@/lib/stock";

export const dynamic = "force-dynamic";

// Insumos del local, con su estado (OK / bajo / sin stock). Los inactivos se
// ocultan salvo que se pidan con ?all=1.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const all = new URL(request.url).searchParams.get("all") === "1";
  const items = await prisma.stockItem.findMany({
    where: { tenantId, ...(all ? {} : { active: true }) },
    orderBy: { name: "asc" },
    select: itemSelect,
  });
  return NextResponse.json(items.map(toItemDTO));
}

const createSchema = z.object({
  name: z.string().trim().min(1, "Falta el nombre del insumo.").max(80, "El nombre es demasiado largo."),
  unit: z.enum(STOCK_UNITS as [string, ...string[]]),
  // Solo para "unidad": cómo se llama ("feta", "porción").
  unitLabel: z.string().trim().max(20, "El nombre de la unidad es demasiado largo.").optional(),
  // En la unidad de control.
  minQuantity: z.number().min(0, "El mínimo no puede ser negativo.").max(1_000_000).default(0),
  initialQuantity: z.number().min(0).max(1_000_000).optional(),
  // Costo por unidad de control.
  lastCost: z.number().min(0).max(100_000_000).optional(),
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
  const unit = b.unit as StockUnit;

  try {
    const created = await prisma.$transaction(async (tx) => {
      const item = await tx.stockItem.create({
        data: {
          tenantId,
          name: b.name,
          unit,
          unitLabel: unit === "UNIT" ? b.unitLabel || null : null,
          minQuantity: toBase(b.minQuantity, unit),
          lastCost: b.lastCost ?? null,
        },
        select: { id: true },
      });
      // Stock inicial: queda en el historial como un ajuste, para que el saldo
      // siempre se pueda reconstruir desde los movimientos.
      if (b.initialQuantity && b.initialQuantity > 0) {
        await applyMovement(tx, {
          tenantId,
          itemId: item.id,
          type: "ADJUSTMENT",
          deltaBase: toBase(b.initialQuantity, unit),
          note: "Stock inicial",
          userName: getUserName(request),
        });
      }
      return tx.stockItem.findUniqueOrThrow({ where: { id: item.id }, select: itemSelect });
    });
    return NextResponse.json(toItemDTO(created), { status: 201 });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ error: "Ya tenés un insumo con ese nombre." }, { status: 409 });
    }
    throw err;
  }
}
