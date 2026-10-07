import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

const schema = z.object({ enabled: z.boolean() });

// Activa o desactiva el control de stock del local. La fecha de inicio se fija
// la primera vez que se activa: desde ahí cuentan los pedidos (los anteriores no
// descuentan). Desactivar no borra nada: insumos e historial se conservan.
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const { enabled } = parsed.data;

  const current = await prisma.settings.findUnique({
    where: { tenantId },
    select: { stockStartedAt: true },
  });
  const settings = await prisma.settings.upsert({
    where: { tenantId },
    create: {
      tenantId,
      storeName: "Mi local",
      stockEnabled: enabled,
      stockStartedAt: enabled ? new Date() : null,
    },
    update: {
      stockEnabled: enabled,
      ...(enabled && !current?.stockStartedAt ? { stockStartedAt: new Date() } : {}),
    },
    select: { stockEnabled: true, stockStartedAt: true },
  });
  return NextResponse.json({
    enabled: settings.stockEnabled,
    startedAt: settings.stockStartedAt?.toISOString() ?? null,
  });
}
