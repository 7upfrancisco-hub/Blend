import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { resolveItems, type ItemInput } from "@/lib/orders";
import { priceAutomaticDiscounts } from "@/lib/discount-pricing";
import { identifyPublicCustomer, priceReward } from "@/lib/loyalty";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { clientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Público (sin auth), igual que /coupons/validate: preview del descuento de un
// beneficio ANTES de pagar. No cobra nada: `createOrder` vuelve a identificar al
// cliente, validar y cotizar el beneficio de cero al confirmar el pedido.
const schema = z.object({
  phone: z.string().trim().min(1).max(30),
  email: z.string().trim().min(1).max(120),
  rewardId: z.string().trim().min(1).max(60),
  orderType: z.enum(["PICKUP", "DELIVERY"]),
  paymentMethod: z.enum(["CASH", "MP", "BANK_TRANSFER"]),
  items: z
    .array(
      z.object({
        productId: z.string().max(60),
        quantity: z.number().int().positive().max(99),
        optionIds: z.array(z.string().max(60)).max(40).optional(),
      })
    )
    .min(1)
    .max(60),
});

export async function POST(
  request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const { phone, email, rewardId, orderType, paymentMethod, items } = parsed.data;

  const identified = await identifyPublicCustomer(tenant.id, phone, email, clientIp(request));
  if ("error" in identified) return identified.error;

  const resolved = await resolveItems(items as ItemInput[], orderType, tenant.id);
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status });
  }

  // Mismo orden y mismo criterio que `createOrder`: el beneficio se cotiza sobre el
  // subtotal que queda después de los descuentos automáticos.
  const discountRules = await prisma.discount.findMany({
    where: { active: true, tenantId: tenant.id },
    orderBy: { createdAt: "asc" },
  });
  const automatic = priceAutomaticDiscounts(
    resolved.pricingLines,
    orderType,
    paymentMethod,
    0,
    discountRules
  );

  const priced = await priceReward(tenant.id, identified.customer.id, rewardId, automatic.itemsTotal);
  if (!priced.ok) {
    return NextResponse.json({ error: priced.error }, { status: priced.status });
  }
  return NextResponse.json({
    rewardId: priced.reward.id,
    programName: priced.reward.programName,
    discountAmount: priced.discountAmount,
  });
}
