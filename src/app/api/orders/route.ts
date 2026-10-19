import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getUserRole, requireTenantId } from "@/lib/tenant";
import { getJornadaStart } from "@/lib/jornada";

export const dynamic = "force-dynamic";

const orderStatusSchema = z.enum([
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "DELIVERED",
  "CANCELLED",
]);

export async function GET(request: Request) {
  const tenantId = requireTenantId(request);

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status");

  let statuses: z.infer<typeof orderStatusSchema>[] | undefined;
  if (statusParam) {
    const parsed = z
      .array(orderStatusSchema)
      .safeParse(statusParam.split(",").map((s) => s.trim()));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parámetro status inválido." },
        { status: 400 }
      );
    }
    statuses = parsed.data;
  }

  // Los pedidos terminados (entregados / cancelados) de jornadas anteriores son historial del
  // negocio: la cocina solo ve los de la jornada en curso, para poder atender un reclamo.
  const finishedAsked = statuses?.some((s) => s === "DELIVERED" || s === "CANCELLED");
  const finishedSince =
    finishedAsked && getUserRole(request) !== "MANAGER"
      ? { createdAt: { gte: await getJornadaStart(tenantId) } }
      : undefined;

  const orders = await prisma.order.findMany({
    where: {
      tenantId,
      status: statuses ? { in: statuses } : { notIn: ["DELIVERED", "CANCELLED"] },
      ...finishedSince,
    },
    include: {
      items: { include: { options: true } },
      payment: true,
      driver: { select: { id: true, name: true, phone: true } },
      couponRedemption: {
        select: { discountAmount: true, coupon: { select: { code: true } } },
      },
      discountApplications: {
        select: { discountId: true, title: true, amount: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // El detalle crudo de la pasarela de pago (rawPayload, providerRef) no le sirve a la cocina.
  if (getUserRole(request) !== "MANAGER") {
    return NextResponse.json(
      orders.map((o) =>
        o.payment ? { ...o, payment: { ...o.payment, rawPayload: null, providerRef: null } } : o
      )
    );
  }
  return NextResponse.json(orders);
}
