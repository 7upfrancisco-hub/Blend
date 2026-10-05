import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// Marca como leídos los mensajes de Blend (al abrir el chat del asistente).
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  await prisma.supportMessage.updateMany({
    where: { tenantId, fromBlend: true, readAt: null },
    data: { readAt: new Date() },
  });
  return NextResponse.json({ ok: true });
}
