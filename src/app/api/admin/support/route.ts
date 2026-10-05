import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { MESSAGE_MAX_LENGTH } from "@/lib/inbox";
import { rateLimit, rlKey, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

function toDTO(m: { id: string; fromBlend: boolean; body: string; createdAt: Date }) {
  return {
    id: m.id,
    fromBlend: m.fromBlend,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  };
}

// La conversación de este local con el asistente de Blend (últimos 200).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const rows = await prisma.supportMessage.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, fromBlend: true, body: true, createdAt: true },
  });
  return NextResponse.json(rows.reverse().map(toDTO));
}

const sendSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Escribí un mensaje.")
    .max(MESSAGE_MAX_LENGTH, `Máximo ${MESSAGE_MAX_LENGTH} caracteres.`),
});

// El local le escribe al asistente (le llega a Blend en /blend-admin/mensajes).
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const parsed = sendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  // Freno al spam: 20 mensajes cada 10 minutos por local.
  const limit = await rateLimit(rlKey("support", tenantId), 20, 600);
  if (!limit.ok) {
    return tooManyRequests("Mandaste muchos mensajes seguidos.", limit.retryAfterSeconds);
  }

  const message = await prisma.supportMessage.create({
    data: { tenantId, fromBlend: false, body: parsed.data.body },
    select: { id: true, fromBlend: true, body: true, createdAt: true },
  });
  return NextResponse.json(toDTO(message), { status: 201 });
}
