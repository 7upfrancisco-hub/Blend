import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { LoyaltyReverseError, loyaltyGate, reverseOrderLoyalty } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

const schema = z.object({
  reason: z.string().trim().min(3, "Indicá el motivo (mínimo 3 letras).").max(150, "El motivo es demasiado largo."),
});

// Anula lo que un pedido entregado le sumó al cliente en Fidelización (por
// ejemplo ante una devolución). No cambia el estado del pedido ni la facturación;
// se puede hacer una sola vez por pedido.
export async function POST(
  request: Request,
  { params }: { params: { orderId: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  try {
    const result = await reverseOrderLoyalty(
      params.orderId,
      tenantId,
      parsed.data.reason,
      getUserName(request)
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof LoyaltyReverseError) {
      const map = {
        NOT_FOUND: ["El pedido no existe.", 404],
        NOT_APPLIED: ["Este pedido no sumó progreso de fidelización, no hay nada para anular.", 409],
        ALREADY_REVERSED: ["Lo que sumó este pedido ya se anuló.", 409],
      } as const;
      const [message, status] = map[err.code];
      return NextResponse.json({ error: message }, { status });
    }
    throw err;
  }
}
