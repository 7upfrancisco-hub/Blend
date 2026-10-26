import { getActor } from "@/lib/audit";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, fiscalResponse, issueCreditNote } from "@/lib/fiscal";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Anula la factura del pedido con una nota de crédito por el total.
export async function POST(request: Request, { params }: { params: { orderId: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;
  return fiscalResponse(await issueCreditNote(tenantId, params.orderId, getActor(request)), 201);
}
