import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { listForLocal } from "@/lib/integrations";

export const dynamic = "force-dynamic";

// Integraciones pagas que el local puede pedir (catálogo de Blend) y el estado
// de cada una en este local (Fase 34).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  return NextResponse.json(await listForLocal(tenantId));
}
