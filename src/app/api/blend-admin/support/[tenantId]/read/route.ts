import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Marca como leídos los mensajes que mandó ese local (al abrir la conversación).
export async function POST(
  _request: Request,
  { params }: { params: { tenantId: string } }
) {
  await prisma.supportMessage.updateMany({
    where: { tenantId: params.tenantId, fromBlend: false, readAt: null },
    data: { readAt: new Date() },
  });
  return NextResponse.json({ ok: true });
}
