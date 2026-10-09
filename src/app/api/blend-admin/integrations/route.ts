import { NextResponse } from "next/server";
import { getCatalog, listPendingRequests } from "@/lib/integrations";

export const dynamic = "force-dynamic";

// Catálogo de integraciones pagas y solicitudes pendientes de confirmar
// (Fase 34).
export async function GET() {
  const [catalog, requests] = await Promise.all([getCatalog(), listPendingRequests()]);
  return NextResponse.json({ catalog, requests });
}
