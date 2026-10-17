import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import {
  createSegment,
  listSegments,
  segmentInputSchema,
  validationMessage,
} from "@/lib/marketing-segments";

export const dynamic = "force-dynamic";

// Audiencias guardadas del local (con cuántos clientes cumple cada una hoy) y las
// audiencias sugeridas. Solo con Blend Marketing activa.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await listSegments(tenantId));
}

export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = segmentInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: validationMessage(parsed.error) }, { status: 400 });
  }
  const result = await createSegment(tenantId, getUserName(request), parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.segment, { status: 201 });
}
