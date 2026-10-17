import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { duplicateTemplate } from "@/lib/marketing-templates";

export const dynamic = "force-dynamic";

// Copia una plantilla propia con el nombre "<nombre> (copia)".
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const result = await duplicateTemplate(tenantId, getUserName(request), params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.template, { status: 201 });
}
