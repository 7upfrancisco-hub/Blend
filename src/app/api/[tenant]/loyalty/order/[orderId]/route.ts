import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { publicLoyaltyPrograms } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// Público (sin sesión): si el pedido participa de Fidelización, para que la pantalla
// de seguimiento le ofrezca al cliente ver su avance. No devuelve ningún dato del
// cliente: el avance se ve ingresando teléfono y email en "Mis beneficios".
export async function GET(
  _request: Request,
  { params }: { params: { tenant: string; orderId: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }

  const order = await prisma.order.findFirst({
    where: { id: params.orderId, tenantId: tenant.id },
    select: { customerId: true },
  });
  if (!order) {
    return NextResponse.json({ error: "Pedido no encontrado." }, { status: 404 });
  }
  const enabled = !!order.customerId && !!(await publicLoyaltyPrograms(tenant.id));
  return NextResponse.json({ enabled });
}
