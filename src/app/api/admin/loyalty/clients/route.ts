import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { loyaltyGate } from "@/lib/loyalty";
import { listLoyaltyClients } from "@/lib/loyalty-panel";

export const dynamic = "force-dynamic";

// Clientes en fidelización (con avance o beneficios), con sus métricas de compra.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;
  const search = new URL(request.url).searchParams.get("search") ?? "";
  return NextResponse.json(await listLoyaltyClients(tenantId, search.slice(0, 60)));
}
