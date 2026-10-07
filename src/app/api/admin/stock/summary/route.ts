import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// Estado del módulo y conteos para el tablero: si está activado y cuántos
// insumos están bajos o sin stock. Responde también con el módulo apagado.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const settings = await prisma.settings.findUnique({
    where: { tenantId },
    select: { stockEnabled: true, stockStartedAt: true, stockAutoHide: true },
  });
  if (!settings?.stockEnabled) {
    return NextResponse.json({ enabled: false, startedAt: null, autoHide: false, items: 0, low: 0, out: 0 });
  }
  const rows = await prisma.$queryRaw<{ items: number; low: number; out: number }[]>`
    SELECT COUNT(*)::int AS items,
      COUNT(*) FILTER (WHERE "quantity" > 0 AND "minQuantity" > 0 AND "quantity" <= "minQuantity")::int AS low,
      COUNT(*) FILTER (WHERE "quantity" <= 0)::int AS out
    FROM "StockItem" WHERE "tenantId" = ${tenantId} AND "active" = true`;
  const r = rows[0] ?? { items: 0, low: 0, out: 0 };
  return NextResponse.json({
    enabled: true,
    startedAt: settings.stockStartedAt?.toISOString() ?? null,
    autoHide: settings.stockAutoHide,
    ...r,
  });
}
