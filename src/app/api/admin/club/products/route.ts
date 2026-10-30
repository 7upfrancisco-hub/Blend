import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import { clubGate } from "@/lib/club";

export const dynamic = "force-dynamic";

// Los productos del catálogo, para elegir los favoritos del Club. Solo lo mínimo (nombre, categoría, precio, foto y
// si hoy se ve en la carta). Solo el gerente, y solo con la integración del Club activa.
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;
  const products = await prisma.product.findMany({
    where: { tenantId },
    orderBy: [{ category: { order: "asc" } }, { order: "asc" }],
    select: { id: true, name: true, price: true, imageUrl: true, available: true, category: { select: { name: true } } },
  });
  return NextResponse.json(
    products.map((p) => ({ id: p.id, name: p.name, price: p.price, imageUrl: p.imageUrl, available: p.available, category: p.category.name }))
  );
}
