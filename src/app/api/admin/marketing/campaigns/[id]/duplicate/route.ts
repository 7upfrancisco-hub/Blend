import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { duplicateCampaign } from "@/lib/marketing-campaigns";

export const dynamic = "force-dynamic";

// Copia una campaña (de cualquier estado) como un borrador nuevo.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const result = await duplicateCampaign(tenantId, getUserName(request), params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.campaign, { status: 201 });
}
