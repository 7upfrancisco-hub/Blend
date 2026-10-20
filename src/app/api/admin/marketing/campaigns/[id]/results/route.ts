import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { getCampaignResults } from "@/lib/marketing-results";

export const dynamic = "force-dynamic";

// Resultados reales de una campaña: enviados, entregados, cupones canjeados, pedidos entregados e
// ingresos atribuidos. No devuelve datos personales de clientes.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const results = await getCampaignResults(tenantId, params.id);
  if (!results) return NextResponse.json({ error: "La campaña no existe." }, { status: 404 });
  return NextResponse.json(results);
}
