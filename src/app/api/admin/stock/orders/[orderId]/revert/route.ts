import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { stockGate } from "@/lib/stock";
import { revertOrderStock, StockRevertError } from "@/lib/stock-orders";

export const dynamic = "force-dynamic";

const schema = z.object({
  reason: z.string().trim().min(3, "Indicá el motivo (mínimo 3 letras).").max(150, "El motivo es demasiado largo."),
});

// Devuelve al stock lo que descontó un pedido entregado. No cambia el estado del
// pedido ni la facturación: es solo una corrección de inventario, con motivo y
// usuario, y se puede hacer una sola vez por pedido.
export async function POST(
  request: Request,
  { params }: { params: { orderId: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  try {
    const result = await revertOrderStock(
      params.orderId,
      tenantId,
      parsed.data.reason,
      getUserName(request)
    );
    return NextResponse.json({ ok: true, items: result.items });
  } catch (err) {
    if (err instanceof StockRevertError) {
      const map = {
        NOT_FOUND: ["El pedido no existe.", 404],
        NOT_APPLIED: ["Este pedido no descontó stock, no hay nada para devolver.", 409],
        ALREADY_REVERSED: ["El stock de este pedido ya se devolvió.", 409],
      } as const;
      const [message, status] = map[err.code];
      return NextResponse.json({ error: message }, { status });
    }
    throw err;
  }
}
