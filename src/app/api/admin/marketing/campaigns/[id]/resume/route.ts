import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { resumeCampaign, runDispatch } from "@/lib/marketing-dispatch";

export const dynamic = "force-dynamic";

// Reanuda una campaña pausada y sigue con los mensajes que faltaban (sin repetir los ya enviados).
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const result = await resumeCampaign(tenantId, getUserName(request), params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  waitUntil(runDispatch(tenantId, params.id).catch((err) => console.error("Marketing: falló el envío:", err)));
  return NextResponse.json({ ok: true });
}
