import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import {
  campaignInputSchema,
  campaignValidationMessage,
  createCampaign,
  listCampaigns,
} from "@/lib/marketing-campaigns";

export const dynamic = "force-dynamic";

// Campañas del local, más lo que el asistente necesita para armarlas (plantillas y audiencias).
// Solo con Blend Marketing activa.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await listCampaigns(tenantId));
}

// Guarda una campaña nueva SIEMPRE como borrador.
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = campaignInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: campaignValidationMessage(parsed.error) }, { status: 400 });
  }
  const result = await createCampaign(tenantId, getUserName(request), parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.campaign, { status: 201 });
}
