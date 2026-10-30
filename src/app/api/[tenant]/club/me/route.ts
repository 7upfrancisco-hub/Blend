import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { clientIp } from "@/lib/rate-limit";
import { getMyBenefits, identifyPublicCustomer } from "@/lib/loyalty";
import { getClubMovements, getClubOrders, isClubEnabled } from "@/lib/club";

export const dynamic = "force-dynamic";

const schema = z.object({
  phone: z.string().trim().min(1).max(30),
  email: z.string().trim().min(1).max(120),
});

// Público (sin sesión): la zona privada del Club. El cliente se identifica con el teléfono y el
// email de sus pedidos (igual que en "Mis beneficios", con el mismo freno de intentos fallidos) y
// recibe su avance, sus beneficios, sus últimos movimientos de Fidelización y sus últimas compras (solo número,
// fecha, total y estado).
export async function POST(
  request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }
  if (!(await isClubEnabled(tenant.id))) {
    return NextResponse.json({ error: "Este local no tiene Club por ahora." }, { status: 404 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Completá tu teléfono y tu email." }, { status: 400 });
  }

  const identified = await identifyPublicCustomer(
    tenant.id,
    parsed.data.phone,
    parsed.data.email,
    clientIp(request)
  );
  if ("error" in identified) return identified.error;

  const [benefits, orders, movements] = await Promise.all([
    getMyBenefits(tenant.id, identified.customer),
    getClubOrders(tenant.id, identified.customer.id),
    getClubMovements(tenant.id, identified.customer.id),
  ]);
  return NextResponse.json({ ...benefits, orders, movements });
}
