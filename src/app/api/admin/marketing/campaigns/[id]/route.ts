import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { campaignInputSchema, campaignValidationMessage, updateCampaign } from "@/lib/marketing-campaigns";

export const dynamic = "force-dynamic";

// Edita una campaña en borrador. Las demás no se editan (409).
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = campaignInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: campaignValidationMessage(parsed.error) }, { status: 400 });
  }
  const result = await updateCampaign(tenantId, getUserName(request), params.id, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.campaign);
}
