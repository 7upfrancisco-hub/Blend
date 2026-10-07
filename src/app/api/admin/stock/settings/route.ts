import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { stockGate } from "@/lib/stock";

export const dynamic = "force-dynamic";

const schema = z.object({ autoHide: z.boolean() });

// Ajustes del módulo de stock. Hoy uno: ocultar de la carta lo que se agotó.
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await stockGate(tenantId);
  if (gate) return gate;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const settings = await prisma.settings.update({
    where: { tenantId },
    data: { stockAutoHide: parsed.data.autoHide },
    select: { stockAutoHide: true },
  });
  return NextResponse.json({ autoHide: settings.stockAutoHide });
}
