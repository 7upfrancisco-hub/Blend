import { NextResponse } from "next/server";
import { z } from "zod";
import type { RecipeScope, StockUnit } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import {
  fromBase,
  sameFamily,
  stockGate,
  toBase,
  unitText,
  STOCK_UNITS,
  type RecipeDTO,
  type RecipeGroupDTO,
} from "@/lib/stock";
import { recipeCost } from "@/lib/stock-orders";

export const dynamic = "force-dynamic";

async function loadRecipe(tenantId: string, productId: string): Promise<RecipeDTO | null> {
  const product = await prisma.product.findFirst({
    where: { id: productId, tenantId },
    select: {
      id: true,
      name: true,
      price: true,
      discountPrice: true,
      recipeLines: {
        orderBy: { createdAt: "asc" },
        select: {
          appliesTo: true,
          quantity: true,
          item: { select: { id: true, name: true, unit: true, unitLabel: true, lastCost: true } },
        },
      },
    },
  });
  if (!product) return null;
  const pmgs = await prisma.productModifierGroup.findMany({
    where: { productId },
    orderBy: { order: "asc" },
    select: { groupId: true, splitQuantity: true, splitUnit: true, group: { select: { name: true } } },
  });
  const groups: RecipeGroupDTO[] = pmgs.map((g) => ({
    groupId: g.groupId,
    groupName: g.group.name,
    splitQuantity:
      g.splitQuantity && g.splitUnit ? fromBase(g.splitQuantity, g.splitUnit) : null,
    splitUnit: g.splitQuantity ? g.splitUnit : null,
  }));
  const c = product.recipeLines.length ? recipeCost(product.recipeLines) : null;
  return {
    productId: product.id,
    name: product.name,
    price: product.discountPrice ?? product.price,
    lines: product.recipeLines.map((l) => ({
      itemId: l.item.id,
      itemName: l.item.name,
      unit: l.item.unit,
      unitText: unitText(l.item.unit, l.item.unitLabel),
      quantity: fromBase(l.quantity, l.item.unit),
      appliesTo: l.appliesTo,
    })),
    groups,
    cost: c ? c.cost : null,
    missingCost: c ? c.missing : 0,
  };
}

export async function GET(
  request: Request,
  { params }: { params: { productId: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const recipe = await loadRecipe(tenantId, params.productId);
  if (!recipe) {
    return NextResponse.json({ error: "El producto no existe." }, { status: 404 });
  }
  return NextResponse.json(recipe);
}

const putSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        // En la unidad indicada (o la del insumo).
        quantity: z.number().gt(0, "La cantidad de cada insumo tiene que ser mayor a cero.").max(1_000_000),
        unit: z.enum(STOCK_UNITS as [string, ...string[]]).optional(),
        appliesTo: z.enum(["ALWAYS", "DELIVERY", "PICKUP"]).default("ALWAYS"),
      })
    )
    .max(60, "La receta tiene demasiados insumos."),
  // Reparto por grupo de adicionales (p. ej. 1 kg entre los gustos elegidos).
  // quantity null = no reparte. Si no se manda, no se toca.
  splits: z
    .array(
      z.object({
        groupId: z.string().min(1),
        quantity: z.number().gt(0, "El reparto tiene que ser mayor a cero.").max(1_000_000).nullable(),
        unit: z.enum(STOCK_UNITS as [string, ...string[]]).optional(),
      })
    )
    .max(20)
    .optional(),
});

// Reemplaza toda la receta del producto. Una lista vacía la borra. Solo afecta
// las entregas futuras: lo ya descontado no cambia.
export async function PUT(
  request: Request,
  { params }: { params: { productId: string } }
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
  const { lines, splits } = parsed.data;

  const product = await prisma.product.findFirst({
    where: { id: params.productId, tenantId },
    select: { id: true },
  });
  if (!product) {
    return NextResponse.json({ error: "El producto no existe." }, { status: 404 });
  }

  const ids = lines.map((l) => l.itemId);
  if (new Set(ids).size !== ids.length) {
    return NextResponse.json(
      { error: "Un insumo aparece dos veces en la receta: sumá las cantidades en una sola línea." },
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

  const data: {
    tenantId: string;
    productId: string;
    itemId: string;
    quantity: ReturnType<typeof toBase>;
    appliesTo: RecipeScope;
  }[] = [];
  for (const l of lines) {
    const item = byId.get(l.itemId)!;
    const unit = (l.unit as StockUnit | undefined) ?? item.unit;
    if (!sameFamily(unit, item.unit)) {
      return NextResponse.json(
        { error: `"${item.name}" se controla en ${unitText(item.unit, item.unitLabel)}: usá una unidad del mismo tipo.` },
        { status: 400 }
      );
    }
    const base = toBase(l.quantity, unit);
    if (base.lte(0)) {
      return NextResponse.json(
        { error: `La cantidad de "${item.name}" es demasiado chica.` },
        { status: 400 }
      );
    }
    data.push({
      tenantId,
      productId: product.id,
      itemId: item.id,
      quantity: base,
      appliesTo: l.appliesTo,
    });
  }

  // Reparto: solo grupos que este producto realmente tiene asignados.
  const splitData: { groupId: string; quantity: ReturnType<typeof toBase> | null; unit: StockUnit | null }[] = [];
  if (splits && splits.length) {
    const assigned = await prisma.productModifierGroup.findMany({
      where: { productId: product.id },
      select: { groupId: true },
    });
    const ok = new Set(assigned.map((a) => a.groupId));
    for (const sp of splits) {
      if (!ok.has(sp.groupId)) {
        return NextResponse.json(
          { error: "Uno de los grupos del reparto no está asignado a este producto." },
          { status: 400 }
        );
      }
      if (sp.quantity === null) {
        splitData.push({ groupId: sp.groupId, quantity: null, unit: null });
      } else {
        const unit = (sp.unit as StockUnit | undefined) ?? "UNIT";
        const base = toBase(sp.quantity, unit);
        if (base.lte(0)) {
          return NextResponse.json({ error: "El reparto es demasiado chico." }, { status: 400 });
        }
        splitData.push({ groupId: sp.groupId, quantity: base, unit });
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.recipeLine.deleteMany({ where: { productId: product.id } });
    if (data.length) await tx.recipeLine.createMany({ data });
    for (const sp of splitData) {
      await tx.productModifierGroup.update({
        where: { productId_groupId: { productId: product.id, groupId: sp.groupId } },
        data: { splitQuantity: sp.quantity, splitUnit: sp.unit },
      });
    }
  });

  return NextResponse.json(await loadRecipe(tenantId, product.id));
}
