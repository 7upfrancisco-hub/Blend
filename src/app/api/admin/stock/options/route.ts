import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import {
  fromBase,
  stockGate,
  unitText,
  type OptionGroupStockDTO,
} from "@/lib/stock";

export const dynamic = "force-dynamic";

// Los grupos de adicionales del local con lo que hace cada opción sobre el stock
// (suma consumo, quita un insumo de la receta, o recibe su parte de un reparto).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const groups = await prisma.modifierGroup.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      type: true,
      active: true,
      options: {
        orderBy: { title: "asc" },
        select: {
          id: true,
          title: true,
          active: true,
          recipeLines: {
            orderBy: { createdAt: "asc" },
            select: {
              effect: true,
              quantity: true,
              item: { select: { id: true, name: true, unit: true, unitLabel: true } },
            },
          },
        },
      },
    },
  });

  const dtos: OptionGroupStockDTO[] = groups.map((g) => ({
    groupId: g.id,
    groupName: g.name,
    type: g.type,
    active: g.active,
    options: g.options.map((o) => ({
      optionId: o.id,
      title: o.title,
      active: o.active,
      lines: o.recipeLines.map((l) => ({
        itemId: l.item.id,
        itemName: l.item.name,
        unit: l.item.unit,
        unitText: unitText(l.item.unit, l.item.unitLabel),
        effect: l.effect,
        quantity: l.effect === "ADD" ? fromBase(l.quantity, l.item.unit) : 0,
      })),
    })),
  }));
  return NextResponse.json(dtos);
}
