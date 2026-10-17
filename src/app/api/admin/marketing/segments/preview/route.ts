import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { previewSegment, segmentFilterSchema, validationMessage } from "@/lib/marketing-segments";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  filter: segmentFilterSchema,
  // Sin canal solo se cuentan los que cumplen los filtros; con canal, además quiénes
  // pueden recibir promociones por él y por qué se excluyó al resto.
  channel: z.enum(["EMAIL", "WHATSAPP"]).nullish(),
});

// Cuántos clientes cumplen un filtro (y un ejemplo de quiénes), sin guardar nada. No devuelve
// teléfonos ni emails.
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: validationMessage(parsed.error) }, { status: 400 });
  }
  return NextResponse.json(
    await previewSegment(tenantId, parsed.data.filter, parsed.data.channel ?? null)
  );
}
