import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { clientIp } from "@/lib/rate-limit";
import { getMyBenefits, identifyPublicCustomer, isLoyaltyEnabled } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

const schema = z.object({
  phone: z.string().trim().min(1).max(30),
  code: z.string().trim().min(1).max(20),
});

// Público (sin sesión): "Mis beneficios". El cliente se identifica con su teléfono
// y su código de fidelización; devuelve su avance y sus beneficios. Los intentos
// fallidos se cuentan (por teléfono y por IP) y frenan el adivinar códigos.
export async function POST(
  request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }
  if (!(await isLoyaltyEnabled(tenant.id))) {
    return NextResponse.json({ error: "Este local no tiene beneficios por ahora." }, { status: 404 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Completá tu teléfono y tu código." }, { status: 400 });
  }

  const identified = await identifyPublicCustomer(
    tenant.id,
    parsed.data.phone,
    parsed.data.code,
    clientIp(request)
  );
  if ("error" in identified) return identified.error;

  return NextResponse.json(await getMyBenefits(tenant.id, identified.customer));
}
