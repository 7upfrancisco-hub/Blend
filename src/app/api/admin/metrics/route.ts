import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getUserRole, requireTenantId } from "@/lib/tenant";
import { getJornadaStart } from "@/lib/jornada";
import type { OrderStatus } from "@/types";

export const dynamic = "force-dynamic";

// Métricas del día para la barra de /comanda. "Hoy" = la jornada operativa del local: desde
// la medianoche de Argentina, o desde la hora de corte que el local configuró (un local que
// atiende pasada la medianoche cuenta ese turno en una sola jornada). Se calcula en memoria
// (un día son pocas filas).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const dayStart = await getJornadaStart(tenantId);

  const orders = await prisma.order.findMany({
    where: { tenantId, createdAt: { gte: dayStart } },
    select: {
      status: true,
      total: true,
      payment: { select: { provider: true, status: true } },
    },
  });

  const byStatus: Record<OrderStatus, number> = {
    PENDING: 0,
    CONFIRMED: 0,
    IN_PROGRESS: 0,
    READY: 0,
    DELIVERED: 0,
    CANCELLED: 0,
  };

  let orderCount = 0;
  let revenue = 0;
  let cashPending = 0;

  for (const o of orders) {
    byStatus[o.status]++;
    if (o.status === "CANCELLED") continue;
    orderCount++;
    revenue += o.total;
    // Efectivo, transferencia y Mercado Pago (por alias) los confirma el local a mano.
    if (o.payment && o.payment.status !== "CONFIRMED") {
      cashPending += o.total;
    }
  }

  // La cocina ve cuántos pedidos hay y en qué estado, pero no cuánto se facturó ni cuánto falta
  // cobrar: esas cifras ni siquiera viajan en la respuesta (ocultarlas en la pantalla no alcanza).
  if (getUserRole(request) !== "MANAGER") {
    return NextResponse.json({ dayStart: dayStart.toISOString(), orders: orderCount, byStatus });
  }

  return NextResponse.json({
    dayStart: dayStart.toISOString(),
    orders: orderCount,
    revenue,
    cashPending,
    byStatus,
  });
}
