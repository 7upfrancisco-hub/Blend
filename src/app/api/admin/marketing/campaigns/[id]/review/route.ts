import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { reviewCampaign } from "@/lib/marketing-campaigns";

export const dynamic = "force-dynamic";

// Revisión final de una campaña: destinatarios posibles, exclusiones con su motivo, semáforos y
// presupuesto, con los datos de este momento. No envía nada.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const review = await reviewCampaign(tenantId, params.id);
  if (!review) return NextResponse.json({ error: "La campaña no existe." }, { status: 404 });
  return NextResponse.json(review);
}
