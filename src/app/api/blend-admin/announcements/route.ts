import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MESSAGE_MAX_LENGTH } from "@/lib/inbox";

export const dynamic = "force-dynamic";

// Historial de avisos enviados, con a quién fueron y cuántos locales ya los
// leyeron (un aviso general cuenta los locales que existían al enviarlo).
export async function GET() {
  const [rows, tenants] = await Promise.all([
    prisma.announcement.findMany({
      // Los avisos automáticos del sistema (alertas de stock) no van acá: son
      // para el local, no los escribió Blend.
      where: { auto: false },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        body: true,
        createdAt: true,
        tenantId: true,
        tenant: { select: { name: true } },
        _count: { select: { reads: true } },
      },
    }),
    prisma.tenant.findMany({ select: { createdAt: true } }),
  ]);

  return NextResponse.json(
    rows.map((a) => ({
      id: a.id,
      body: a.body,
      createdAt: a.createdAt.toISOString(),
      tenantId: a.tenantId,
      tenantName: a.tenant?.name ?? null,
      readBy: a._count.reads,
      total: a.tenantId
        ? 1
        : tenants.filter((t) => t.createdAt <= a.createdAt).length,
    }))
  );
}

const createSchema = z.object({
  // null / ausente = para todos los locales.
  tenantId: z.string().trim().min(1).nullish(),
  body: z
    .string()
    .trim()
    .min(1, "Escribí el aviso.")
    .max(MESSAGE_MAX_LENGTH, `Máximo ${MESSAGE_MAX_LENGTH} caracteres.`),
});

export async function POST(request: Request) {
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const { tenantId, body } = parsed.data;

  if (tenantId) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) {
      return NextResponse.json({ error: "El local no existe." }, { status: 404 });
    }
  }

  const announcement = await prisma.announcement.create({
    data: { tenantId: tenantId ?? null, body },
    select: { id: true },
  });
  return NextResponse.json(announcement, { status: 201 });
}
