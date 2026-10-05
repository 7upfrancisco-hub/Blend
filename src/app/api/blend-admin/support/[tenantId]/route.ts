import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MESSAGE_MAX_LENGTH } from "@/lib/inbox";

export const dynamic = "force-dynamic";

function toDTO(m: { id: string; fromBlend: boolean; body: string; createdAt: Date }) {
  return {
    id: m.id,
    fromBlend: m.fromBlend,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  };
}

// Conversación con un local (últimos 200 mensajes, del más viejo al más nuevo).
export async function GET(
  _request: Request,
  { params }: { params: { tenantId: string } }
) {
  const rows = await prisma.supportMessage.findMany({
    where: { tenantId: params.tenantId },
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

// Blend le responde a un local (le aparece en el chat del asistente).
export async function POST(
  request: Request,
  { params }: { params: { tenantId: string } }
) {
  const parsed = sendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const tenant = await prisma.tenant.findUnique({
    where: { id: params.tenantId },
    select: { id: true },
  });
  if (!tenant) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }
  const message = await prisma.supportMessage.create({
    data: { tenantId: tenant.id, fromBlend: true, body: parsed.data.body },
    select: { id: true, fromBlend: true, body: true, createdAt: true },
  });
  return NextResponse.json(toDTO(message), { status: 201 });
}
