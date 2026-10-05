import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { createSupportMessage, messageSelect, parseMessageRequest, toMessageDTO } from "@/lib/inbox";
import { notifySupportMessage } from "@/lib/notify-email";
import { rateLimit, rlKey, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// La conversación de este local con el asistente de Blend (últimos 200).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const rows = await prisma.supportMessage.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: messageSelect,
  });
  return NextResponse.json(rows.reverse().map(toMessageDTO));
}

// El local le escribe al asistente (le llega a Blend en /blend-admin/mensajes y
// por mail). Acepta JSON ({ body }) o multipart con un archivo adjunto.
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);

  // Freno al spam: 20 mensajes cada 10 minutos por local.
  const limit = await rateLimit(rlKey("support", tenantId), 20, 600);
  if (!limit.ok) {
    return tooManyRequests("Mandaste muchos mensajes seguidos.", limit.retryAfterSeconds);
  }

  const parsed = await parseMessageRequest(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  const message = await createSupportMessage(tenantId, false, parsed.message);

  waitUntil(
    notifySupportMessage({
      tenantId,
      messageId: message.id,
      body: message.body,
      fileName: message.file?.name ?? null,
    })
  );

  return NextResponse.json(message, { status: 201 });
}
