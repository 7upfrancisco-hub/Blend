import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import {
  deleteSegment,
  segmentInputSchema,
  updateSegment,
  validationMessage,
} from "@/lib/marketing-segments";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = segmentInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: validationMessage(parsed.error) }, { status: 400 });
  }
  const result = await updateSegment(tenantId, getUserName(request), params.id, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.segment);
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const result = await deleteSegment(tenantId, getUserName(request), params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return new NextResponse(null, { status: 204 });
}
