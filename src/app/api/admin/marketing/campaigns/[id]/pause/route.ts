import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { pauseCampaign } from "@/lib/marketing-dispatch";

export const dynamic = "force-dynamic";

// Pausa una campaña: el envío se corta en el próximo mensaje.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const result = await pauseCampaign(tenantId, getUserName(request), params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
