import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, fiscalResponse, verifyInvoice } from "@/lib/fiscal";

export const dynamic = "force-dynamic";

// Consulta a ARCA si el comprobante guardado existe allá con el mismo CAE.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;
  return fiscalResponse(await verifyInvoice(tenantId, params.id));
}
