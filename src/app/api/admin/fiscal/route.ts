import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, getFiscalConfig } from "@/lib/fiscal";

export const dynamic = "force-dynamic";

// Datos fiscales del local y estado del certificado de Blend. Responde 409 si la integración
// de Factura electrónica no está activa en ese local.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await getFiscalConfig(tenantId));
}
