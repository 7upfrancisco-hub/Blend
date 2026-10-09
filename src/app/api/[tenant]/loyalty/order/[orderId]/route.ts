import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { ensureLoyaltyCode, publicLoyaltyPrograms } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// Público (sin sesión): el código de fidelización del cliente de un pedido, para
// mostrarlo en la pantalla de seguimiento. El id del pedido (cuid, no adivinable)
// es lo que da acceso, igual que el seguimiento. El código solo sirve junto con el
// teléfono del cliente, que no sale por ningún endpoint público. Si el local no
// tiene Fidelización activa (o no hay programas), no devuelve nada y no se crea
// ningún código.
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
  if (!order.customerId || !(await publicLoyaltyPrograms(tenant.id))) {
    return NextResponse.json({ code: null });
  }
  return NextResponse.json({ code: await ensureLoyaltyCode(order.customerId, tenant.id) });
}
