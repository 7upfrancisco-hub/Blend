import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { getMyBenefits, publicLoyaltyPrograms } from "@/lib/loyalty";
import { orderSurpriseView } from "@/lib/loyalty-surprise-panel";

export const dynamic = "force-dynamic";

// Público (sin sesión): el avance de fidelización del cliente de un pedido, para
// mostrarlo en la pantalla de seguimiento (lo ya ganado y lo pendiente de cobro).
// El id del pedido (cuid, no adivinable) es lo que da acceso, igual que el
// seguimiento. Solo devuelve el avance en barras: nada del teléfono ni del email.
// Si el local no tiene Fidelización activa (o no hay programas ni sorpresas), `enabled` es false.
// Las sorpresas del pedido (en cuáles participa y si ganó) vienen en `surprises`.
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
  if (!order.customer) return NextResponse.json({ enabled: false });
  const [programs, surprises] = await Promise.all([
    publicLoyaltyPrograms(tenant.id),
    orderSurpriseView(tenant.id, params.orderId),
  ]);
  const hasSurprises = surprises.results.length > 0 || surprises.pending.length > 0;
  if (!programs && !hasSurprises) {
    return NextResponse.json({ enabled: false });
  }
  const benefits = await getMyBenefits(tenant.id, order.customer);
  return NextResponse.json({
    enabled: true,
    programs: programs ?? [],
    progress: benefits.progress,
    pending: benefits.pending,
    surprises,
  });
}
