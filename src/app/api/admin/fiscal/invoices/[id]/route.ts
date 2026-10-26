import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, getInvoice } from "@/lib/fiscal";

export const dynamic = "force-dynamic";

// Un comprobante (para imprimir el ticket). Solo si es de este local.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;
  const invoice = await getInvoice(tenantId, params.id);
  if (!invoice) return NextResponse.json({ error: "El comprobante no existe." }, { status: 404 });
  return NextResponse.json(invoice);
}
