import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { cancelCampaign, cancelInputSchema } from "@/lib/marketing-campaigns";

export const dynamic = "force-dynamic";

// Cancela un borrador. El motivo es obligatorio y queda en el registro de auditoría.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = cancelInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Anotá el motivo." }, { status: 400 });
  }
  const result = await cancelCampaign(tenantId, getUserName(request), params.id, parsed.data.reason);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.campaign);
}
