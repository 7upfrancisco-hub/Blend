import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import { clubGate } from "@/lib/club";
import { getClubStats } from "@/lib/club-events";

export const dynamic = "force-dynamic";

// Cuánto se usa el Club (últimos 30 días): secciones abiertas, favoritos más tocados, visitas a premios, pedidos
// empezados y premios elegidos. Solo el gerente. Sin datos de clientes.
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await getClubStats(tenantId, 30));
}
