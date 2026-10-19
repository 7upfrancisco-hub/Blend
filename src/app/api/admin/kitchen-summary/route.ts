import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { argentinaMonthStart } from "@/lib/ar-time";
import { getJornadaStart } from "@/lib/jornada";
import type { OrderStatus } from "@/types";

export const dynamic = "force-dynamic";

// Pedidos que el local aceptó (mismo criterio que las métricas del gerente).
const ACCEPTED: OrderStatus[] = ["CONFIRMED", "IN_PROGRESS", "READY", "DELIVERED"];
const TOP = 8;

// Resumen para el dashboard de cocina: habla de PRODUCTOS (qué se vende más, qué está pausado),
// nunca de plata. Por diseño esta respuesta no lleva ningún importe: no hay precios, totales ni
// facturación, así que no hay nada para filtrar del lado de la pantalla.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);

  async function topSince(since: Date) {
    const rows = await prisma.orderItem.groupBy({
      by: ["productName"],
      where: { order: { tenantId, status: { in: ACCEPTED }, createdAt: { gte: since } } },
      _sum: { quantity: true },
    });
    return rows
      .map((r) => ({ name: r.productName, units: r._sum.quantity ?? 0 }))
      .filter((r) => r.units > 0)
      .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name))
      .slice(0, TOP);
  }

  const [month, today, paused] = await Promise.all([
    topSince(argentinaMonthStart()),
    getJornadaStart(tenantId).then(topSince),
    prisma.product.findMany({
      where: {
        tenantId,
        OR: [{ available: false }, { availableDelivery: false }, { availablePickup: false }],
      },
      select: {
        name: true,
        available: true,
        availableDelivery: true,
        availablePickup: true,
        category: { select: { name: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  return NextResponse.json({
    topMonth: month,
    topToday: today,
    paused: paused.map((p) => ({
      name: p.name,
      category: p.category?.name ?? null,
      // Qué le falta: todo el producto o solo un canal.
      status: !p.available
        ? "unavailable"
        : !p.availableDelivery && !p.availablePickup
          ? "unavailable"
          : !p.availableDelivery
            ? "noDelivery"
            : "noPickup",
    })),
  });
}
