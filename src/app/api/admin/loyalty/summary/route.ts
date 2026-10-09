import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { loyaltyGate } from "@/lib/loyalty";
import { loyaltySummary } from "@/lib/loyalty-panel";

export const dynamic = "force-dynamic";

// Indicadores del programa de fidelización (pestaña Resumen).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await loyaltySummary(tenantId));
}
