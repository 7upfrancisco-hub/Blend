import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { stockGate } from "@/lib/stock";

export const dynamic = "force-dynamic";

// Atajo "controlar por unidades" para productos sin receta (una gaseosa, una
// empanada): crea (o reutiliza) un insumo con el nombre del producto y le arma una
// receta de 1 unidad. Cada venta descuenta una unidad de ese insumo.
export async function POST(
  request: Request,
  { params }: { params: { productId: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const product = await prisma.product.findFirst({
    where: { id: params.productId, tenantId },
    select: { id: true, name: true, _count: { select: { recipeLines: true } } },
  });
  if (!product) {
    return NextResponse.json({ error: "El producto no existe." }, { status: 404 });
  }
  if (product._count.recipeLines > 0) {
    return NextResponse.json(
      { error: "Este producto ya tiene receta. Editala desde ahí." },
      { status: 409 }
    );
  }

  const name = product.name.slice(0, 80);
  const item = await prisma.$transaction(async (tx) => {
    const existing = await tx.stockItem.findFirst({ where: { tenantId, name }, select: { id: true } });
    const itemId =
      existing?.id ??
      (
        await tx.stockItem.create({
          data: { tenantId, name, unit: "UNIT", unitLabel: "u." },
          select: { id: true },
        })
      ).id;
    await tx.recipeLine.create({
      data: { tenantId, productId: product.id, itemId, quantity: 1, appliesTo: "ALWAYS" },
    });
    return { id: itemId, reused: !!existing };
  });

  return NextResponse.json({ itemId: item.id, reused: item.reused }, { status: 201 });
}
