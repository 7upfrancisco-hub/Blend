import { NextResponse } from "next/server";
import { getActor } from "@/lib/audit";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, fiscalResponse, profileInputSchema, saveFiscalProfile } from "@/lib/fiscal";

export const dynamic = "force-dynamic";

// Guarda los datos fiscales del local (CUIT, razón social, punto de venta, entorno).
export async function PUT(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;

  const parsed = profileInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos." }, { status: 400 });
  }
  return fiscalResponse(await saveFiscalProfile(tenantId, parsed.data, getActor(request)));
}
