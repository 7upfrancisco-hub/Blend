import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { getMarketingSummary, marketingGate } from "@/lib/marketing";

export const dynamic = "force-dynamic";

// Resumen de Blend Marketing para el local. Responde 409 si la integración no está
// activa en ese local.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await getMarketingSummary(tenantId));
}
