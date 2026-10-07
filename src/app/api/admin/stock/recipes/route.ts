import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { stockGate, type RecipeSummaryDTO } from "@/lib/stock";
import { recipeCost } from "@/lib/stock-orders";

export const dynamic = "force-dynamic";

// Todos los productos del local con el estado de su receta: sirve para ver cuáles
// faltan ("recetas pendientes") y qué margen deja cada uno.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const products = await prisma.product.findMany({
    where: { tenantId },
    orderBy: [{ category: { order: "asc" } }, { order: "asc" }],
    select: {
      id: true,
      name: true,
      price: true,
      discountPrice: true,
      available: true,
      category: { select: { name: true } },
      recipeLines: {
        select: { quantity: true, item: { select: { unit: true, lastCost: true } } },
      },
      // Un producto que reparte una cantidad entre sus gustos también "tiene receta".
      modifierGroups: { where: { splitQuantity: { not: null } }, select: { groupId: true } },
    },
  });

  const rows: RecipeSummaryDTO[] = products.map((p) => {
    const c = p.recipeLines.length ? recipeCost(p.recipeLines) : null;
    return {
      productId: p.id,
      name: p.name,
      categoryName: p.category.name,
      available: p.available,
      price: p.discountPrice ?? p.price,
      lines: p.recipeLines.length,
      splits: p.modifierGroups.length,
      cost: c ? c.cost : null,
      missingCost: c ? c.missing : 0,
    };
  });
  return NextResponse.json(rows);
}
