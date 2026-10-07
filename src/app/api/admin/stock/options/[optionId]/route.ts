import { NextResponse } from "next/server";
import { z } from "zod";
import type { StockUnit } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { sameFamily, stockGate, toBase, unitText, STOCK_UNITS } from "@/lib/stock";

export const dynamic = "force-dynamic";

const putSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        // ADD = consume más; REMOVE = quita el insumo de la receta del producto;
        // SPLIT = es un gusto que recibe su parte del reparto.
        effect: z.enum(["ADD", "REMOVE", "SPLIT"]),
        quantity: z.number().min(0).max(1_000_000).optional(),
        unit: z.enum(STOCK_UNITS as [string, ...string[]]).optional(),
      })
    )
    .max(20, "Demasiados insumos para un adicional."),
});

// Reemplaza todo lo que este adicional hace sobre el stock. Una lista vacía lo
// deja sin efecto. Solo afecta las entregas futuras.
export async function PUT(
  request: Request,
  { params }: { params: { optionId: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const { lines } = parsed.data;

  const option = await prisma.modifierOption.findFirst({
    where: { id: params.optionId, group: { tenantId } },
    select: { id: true },
  });
  if (!option) {
    return NextResponse.json({ error: "El adicional no existe." }, { status: 404 });
  }

  const ids = lines.map((l) => l.itemId);
  if (new Set(ids).size !== ids.length) {
    return NextResponse.json(
      { error: "Un insumo aparece dos veces: un adicional tiene un solo efecto por insumo." },
      { status: 400 }
    );
  }
  const items = ids.length
    ? await prisma.stockItem.findMany({
        where: { id: { in: ids }, tenantId },
        select: { id: true, name: true, unit: true, unitLabel: true },
      })
    : [];
  if (items.length !== ids.length) {
    return NextResponse.json({ error: "Alguno de los insumos ya no existe." }, { status: 400 });
  }
  const byId = new Map(items.map((i) => [i.id, i]));

  const data = [];
  for (const l of lines) {
    const item = byId.get(l.itemId)!;
    let quantity = toBase(0, item.unit);
    if (l.effect === "ADD") {
      const unit = (l.unit as StockUnit | undefined) ?? item.unit;
      if (!sameFamily(unit, item.unit)) {
        return NextResponse.json(
          { error: `"${item.name}" se controla en ${unitText(item.unit, item.unitLabel)}: usá una unidad del mismo tipo.` },
          { status: 400 }
        );
      }
      if (!l.quantity || l.quantity <= 0) {
        return NextResponse.json(
          { error: `Indicá cuánto consume "${item.name}" (mayor a cero).` },
          { status: 400 }
        );
      }
      quantity = toBase(l.quantity, unit);
      if (quantity.lte(0)) {
        return NextResponse.json(
          { error: `La cantidad de "${item.name}" es demasiado chica.` },
          { status: 400 }
        );
      }
    }
    data.push({ tenantId, optionId: option.id, itemId: item.id, effect: l.effect, quantity });
  }

  await prisma.$transaction([
    prisma.optionRecipeLine.deleteMany({ where: { optionId: option.id } }),
    prisma.optionRecipeLine.createMany({ data }),
  ]);
  return NextResponse.json({ ok: true, lines: data.length });
}
