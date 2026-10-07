import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { StockUnit } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import {
  itemSelect,
  sameFamily,
  stockGate,
  toBase,
  toItemDTO,
  STOCK_UNITS,
} from "@/lib/stock";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().trim().min(1, "Falta el nombre del insumo.").max(80, "El nombre es demasiado largo.").optional(),
  unit: z.enum(STOCK_UNITS as [string, ...string[]]).optional(),
  unitLabel: z.string().trim().max(20, "El nombre de la unidad es demasiado largo.").nullable().optional(),
  // En la unidad de control (la nueva, si se cambia a la vez).
  minQuantity: z.number().min(0, "El mínimo no puede ser negativo.").max(1_000_000).optional(),
  lastCost: z.number().min(0).max(100_000_000).nullable().optional(),
  active: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const b = parsed.data;

  const existing = await prisma.stockItem.findFirst({
    where: { id: params.id, tenantId },
    select: { unit: true, unitLabel: true, _count: { select: { movements: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "El insumo no existe." }, { status: 404 });
  }

  const newUnit = (b.unit as StockUnit | undefined) ?? existing.unit;
  // Pasar de kg a g (misma familia) es solo cambiar cómo se muestra; pasar de
  // peso a litros o unidades cambiaría lo que significan las existencias: solo si
  // todavía no tiene movimientos.
  if (
    newUnit !== existing.unit &&
    !sameFamily(newUnit, existing.unit) &&
    existing._count.movements > 0
  ) {
    return NextResponse.json(
      {
        error:
          "Este insumo ya tiene movimientos: solo podés cambiar entre unidades del mismo tipo (por ejemplo kg y g).",
      },
      { status: 400 }
    );
  }

  try {
    await prisma.stockItem.update({
      where: { id: params.id },
      data: {
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.unit !== undefined ? { unit: newUnit } : {}),
        ...(b.unitLabel !== undefined || b.unit !== undefined
          ? { unitLabel: newUnit === "UNIT" ? (b.unitLabel ?? existing.unitLabel) : null }
          : {}),
        ...(b.minQuantity !== undefined ? { minQuantity: toBase(b.minQuantity, newUnit) } : {}),
        ...(b.lastCost !== undefined ? { lastCost: b.lastCost } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ error: "Ya tenés un insumo con ese nombre." }, { status: 409 });
    }
    throw err;
  }
  const updated = await prisma.stockItem.findUniqueOrThrow({
    where: { id: params.id },
    select: itemSelect,
  });
  return NextResponse.json(toItemDTO(updated));
}

// Solo se puede borrar un insumo que nunca tuvo movimientos (si no, se pierde el
// historial): los demás se desactivan.
export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const existing = await prisma.stockItem.findFirst({
    where: { id: params.id, tenantId },
    select: { _count: { select: { movements: true, recipeLines: true, optionLines: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "El insumo no existe." }, { status: 404 });
  }
  if (existing._count.recipeLines + existing._count.optionLines > 0) {
    return NextResponse.json(
      { error: "Este insumo se usa en recetas y no se puede borrar. Sacalo de las recetas o desactivalo." },
      { status: 409 }
    );
  }
  if (existing._count.movements > 0) {
    return NextResponse.json(
      { error: "Este insumo tiene historial y no se puede borrar. Desactivalo para ocultarlo." },
      { status: 409 }
    );
  }
  await prisma.stockItem.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
