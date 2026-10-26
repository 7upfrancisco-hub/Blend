import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, getOrderFiscal } from "@/lib/fiscal";

export const dynamic = "force-dynamic";

// Factura y nota de crédito de un pedido (null si todavía no se emitieron).
export async function GET(request: Request, { params }: { params: { orderId: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await getOrderFiscal(tenantId, params.orderId));
}
