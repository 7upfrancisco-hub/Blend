import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import {
  createTemplate,
  listTemplates,
  templateInputSchema,
  templateValidationMessage,
} from "@/lib/marketing-templates";

export const dynamic = "force-dynamic";

// Plantillas de mensaje del local. Solo con Blend Marketing activa.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await listTemplates(tenantId));
}

export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = templateInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: templateValidationMessage(parsed.error) }, { status: 400 });
  }
  const result = await createTemplate(tenantId, getUserName(request), parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.template, { status: 201 });
}
