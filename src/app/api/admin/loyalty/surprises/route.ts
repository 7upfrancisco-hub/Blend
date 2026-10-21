import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { createSurprise, surpriseGate, surpriseInputSchema } from "@/lib/loyalty-surprise";
import { listSurprises } from "@/lib/loyalty-surprise-panel";

export const dynamic = "force-dynamic";

// Sorpresas de Fidelización del local.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await surpriseGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await listSurprises(tenantId));
}

export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await surpriseGate(tenantId);
  if (gate) return gate;

  const parsed = surpriseInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const result = await createSurprise(tenantId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ id: result.data.id }, { status: 201 });
}
