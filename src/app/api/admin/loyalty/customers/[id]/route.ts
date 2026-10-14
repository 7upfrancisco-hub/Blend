import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { getCustomerLoyalty, loyaltyGate } from "@/lib/loyalty";
import { customerLoyaltyHistory } from "@/lib/loyalty-panel";

export const dynamic = "force-dynamic";

const emailSchema = z.object({
  email: z.string().trim().email("Ese email no es válido.").max(120, "El email es demasiado largo."),
});

// El local corrige el email de un cliente (por ejemplo si cambió de mail). Es lo
// único que puede cambiarlo: los pedidos de la carta no pisan el email guardado.
export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const parsed = emailSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const res = await prisma.customer.updateMany({
    where: { id: params.id, tenantId },
    data: { email: parsed.data.email },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "El cliente no existe." }, { status: 404 });
  }
  return NextResponse.json({ email: parsed.data.email });
}

// Email, avance y beneficios de un cliente (para su ficha en el panel).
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
  const [loyalty, history] = await Promise.all([
    getCustomerLoyalty(tenantId, customer.id),
    customerLoyaltyHistory(tenantId, customer.id),
  ]);
  return NextResponse.json({ ...loyalty, history });
}
