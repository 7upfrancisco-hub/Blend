import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, listInvoices } from "@/lib/fiscal";

export const dynamic = "force-dynamic";

// Últimos comprobantes emitidos por el local.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await listInvoices(tenantId));
}
