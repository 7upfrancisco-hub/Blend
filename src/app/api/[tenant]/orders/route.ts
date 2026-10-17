import { NextResponse } from "next/server";
import { toPublicOrder } from "@/lib/public-order";
import { createOrder, createOrderSchema } from "@/lib/orders";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { normalizeArPhone } from "@/lib/phone";
import { recordCheckoutOptIn } from "@/lib/marketing-consent";
import { clientIp, rateLimit, rlKey, tooManyRequests } from "@/lib/rate-limit";
import {
  clearLoyaltyFailures,
  loyaltyAttemptsBlocked,
  recordLoyaltyFailure,
} from "@/lib/loyalty";

// Límites de la creación pública de pedidos. El fino va por teléfono (un
// cliente real no hace más de unos pocos pedidos en media hora); el de IP es
// amplio a propósito, porque muchos celulares comparten una misma IP (redes
// móviles, el wifi del propio local) y no hay que bloquear a clientes reales.
const ORDERS_PER_PHONE = 5;
const PHONE_WINDOW_SECONDS = 30 * 60;
const ORDERS_PER_IP = 20;
const IP_WINDOW_SECONDS = 10 * 60;

export const dynamic = "force-dynamic";

// Público (sin auth): creación de pedidos desde el checkout de /<tenant>/checkout.
export async function POST(
  request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }

  const parsed = createOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos del pedido inválidos." },
      { status: 400 }
    );
  }

  // En la carta el email es obligatorio: junto con el teléfono es cómo el cliente
  // ve su avance y usa sus beneficios (el pedido manual del local no lo exige).
  if (!parsed.data.customerEmail) {
    return NextResponse.json({ error: "Falta tu email." }, { status: 400 });
  }

  const phoneKey =
    normalizeArPhone(parsed.data.customerPhone) ?? parsed.data.customerPhone.replace(/\D/g, "");
  const [byPhone, byIp] = await Promise.all([
    rateLimit(rlKey("order-phone", tenant.id, phoneKey), ORDERS_PER_PHONE, PHONE_WINDOW_SECONDS),
    rateLimit(rlKey("order-ip", tenant.id, clientIp(request)), ORDERS_PER_IP, IP_WINDOW_SECONDS),
  ]);
  if (!byPhone.ok || !byIp.ok) {
    return tooManyRequests(
      "Hiciste muchos pedidos seguidos. Si necesitás otro, llamá al local.",
      Math.max(byPhone.retryAfterSeconds, byIp.retryAfterSeconds)
    );
  }

  // Con un beneficio de fidelización el cliente se identifica con su teléfono y su
  // email: los intentos con un email incorrecto se cuentan igual que en "Mis beneficios".
  const usesReward = !!parsed.data.loyaltyRewardId;
  const ip = clientIp(request);
  if (usesReward) {
    const blocked = await loyaltyAttemptsBlocked(tenant.id, parsed.data.customerPhone, ip);
    if (blocked) return blocked;
  }

  const result = await createOrder(parsed.data, {
    enforceStoreStatus: true,
    enforceDeliveryZone: true,
    tenantId: tenant.id,
  });
  if (!result.ok) {
    if (usesReward && result.status === 403) {
      await recordLoyaltyFailure(tenant.id, parsed.data.customerPhone, ip);
    }
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  if (usesReward) await clearLoyaltyFailures(tenant.id, parsed.data.customerPhone, ip);
  // Casilla de promociones: solo registra el "sí" (nunca revoca) y nunca hace fallar el pedido.
  if (parsed.data.marketingOptIn && result.order.customerId) {
    await recordCheckoutOptIn({
      tenantId: tenant.id,
      customerId: result.order.customerId,
      orderId: result.order.id,
    });
  }
  return NextResponse.json(toPublicOrder(result.order), { status: 201 });
}
