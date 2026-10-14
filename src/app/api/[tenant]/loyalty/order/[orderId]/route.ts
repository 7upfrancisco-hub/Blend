import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { getMyBenefits, publicLoyaltyPrograms } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// Público (sin sesión): el avance de fidelización del cliente de un pedido, para
// mostrarlo en la pantalla de seguimiento (lo ya ganado y lo pendiente de cobro).
// El id del pedido (cuid, no adivinable) es lo que da acceso, igual que el
// seguimiento. Solo devuelve el avance en barras: nada del teléfono ni del email.
// Si el local no tiene Fidelización activa (o no hay programas), `enabled` es false.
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
    select: { customer: { select: { id: true, firstName: true } } },
  });
  if (!order) {
    return NextResponse.json({ error: "Pedido no encontrado." }, { status: 404 });
  }
  const programs = order.customer ? await publicLoyaltyPrograms(tenant.id) : null;
  if (!order.customer || !programs) {
    return NextResponse.json({ enabled: false });
  }
  const benefits = await getMyBenefits(tenant.id, order.customer);
  return NextResponse.json({
    enabled: true,
    programs,
    progress: benefits.progress,
    pending: benefits.pending,
  });
}
