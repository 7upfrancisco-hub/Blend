import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { getCustomerLoyalty, loyaltyGate } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// Código, avance y beneficios de un cliente (para su ficha en el panel). Si el
// cliente todavía no tiene código de fidelización, se le genera acá.
export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const customer = await prisma.customer.findFirst({
    where: { id: params.id, tenantId },
    select: { id: true },
  });
  if (!customer) {
    return NextResponse.json({ error: "El cliente no existe." }, { status: 404 });
  }
  return NextResponse.json(await getCustomerLoyalty(tenantId, customer.id, { createCode: true }));
}
