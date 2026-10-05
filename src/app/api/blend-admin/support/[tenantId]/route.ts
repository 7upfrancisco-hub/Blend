import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createSupportMessage, messageSelect, parseMessageRequest, toMessageDTO } from "@/lib/inbox";

export const dynamic = "force-dynamic";

// Conversación con un local (últimos 200 mensajes, del más viejo al más nuevo).
export async function GET(
  _request: Request,
  { params }: { params: { tenantId: string } }
) {
  const rows = await prisma.supportMessage.findMany({
    where: { tenantId: params.tenantId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: messageSelect,
  });
  return NextResponse.json(rows.reverse().map(toMessageDTO));
}

// Blend le escribe a un local (le aparece en el chat del asistente). Acepta
// JSON ({ body }) o multipart con un archivo adjunto (p. ej. una factura).
export async function POST(
  request: Request,
  { params }: { params: { tenantId: string } }
) {
  const parsed = await parseMessageRequest(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }
  const tenant = await prisma.tenant.findUnique({
    where: { id: params.tenantId },
    select: { id: true },
  });
  if (!tenant) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }
  const message = await createSupportMessage(tenant.id, true, parsed.message);
  return NextResponse.json(message, { status: 201 });
}
