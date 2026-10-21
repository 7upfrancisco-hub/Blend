import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { surpriseGate } from "@/lib/loyalty-surprise";
import { listSurpriseEntries } from "@/lib/loyalty-surprise-panel";

export const dynamic = "force-dynamic";

// Libro de participaciones de una sorpresa: cada pedido, su lugar en el bloque y si ganó.
export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await surpriseGate(tenantId);
  if (gate) return gate;
  const page = Number(new URL(request.url).searchParams.get("page") ?? "1") || 1;
  const result = await listSurpriseEntries(tenantId, params.id, page);
  if (!result) return NextResponse.json({ error: "La sorpresa no existe." }, { status: 404 });
  return NextResponse.json(result);
}
