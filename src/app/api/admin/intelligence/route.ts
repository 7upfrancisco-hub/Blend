import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { computeIntelligence, intelligenceGate } from "@/lib/intelligence";

export const dynamic = "force-dynamic";

// Mensajes de Blend Intelligence para el local (solo lectura). Responde 409 si el
// local no tiene la integración activa.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await intelligenceGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await computeIntelligence(tenantId));
}
