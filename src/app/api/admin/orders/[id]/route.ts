import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { notifyOrderConfirmed } from "@/lib/notifications/whatsapp";
import { notifyOrderReady } from "@/lib/push";
import { orderInclude } from "@/lib/orders";
import { canTransition, transitionError } from "@/lib/order-status";
import { applyStockAfterDelivery } from "@/lib/stock-orders";
import { applyLoyaltyAfterDelivery, releaseOrderReward } from "@/lib/loyalty";
import { requireTenantId } from "@/lib/tenant";
import { getActor, recordAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const patchOrderSchema = z
  .object({
    status: z
      .enum([
        "PENDING",
        "CONFIRMED",
        "IN_PROGRESS",
        "READY",
        "DELIVERED",
        "CANCELLED",
      ])
      .optional(),
    markPaid: z.boolean().optional(),
    // string = asignar ese repartidor; null = desasignar.
    driverId: z.string().nullable().optional(),
    // Demora extra en minutos para este pedido (0 = sin demora).
    extraDelayMinutes: z.number().int().min(0).max(240).optional(),
    // Motivo de cancelación. Obligatorio al pasar a CANCELLED (ver refine abajo).
    cancelReason: z.string().trim().min(3).max(300).optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.markPaid !== undefined ||
      data.driverId !== undefined ||
      data.extraDelayMinutes !== undefined,
    { message: "No hay nada para actualizar." }
  )
  .refine(
    (data) => data.status !== "CANCELLED" || !!data.cancelReason,
    {
      message: "Indicá un motivo para cancelar el pedido.",
      path: ["cancelReason"],
    }
  );

// El estado del pedido cambió entre que se leyó y se quiso actualizar (otra
// persona lo aceptó, lo canceló, etc.).
class OrderChangedError extends Error {}

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const parsed = patchOrderSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const { status, markPaid, driverId, extraDelayMinutes, cancelReason } =
    parsed.data;

  const existing = await prisma.order.findFirst({
    where: { id: params.id, tenantId },
    include: { payment: true, driver: { select: { name: true } } },
  });
  if (!existing) {
    return NextResponse.json(
      { error: "El pedido no existe." },
      { status: 404 }
    );
  }

  // Cambio de estado real (repetir el mismo estado es un no-op, no un error:
  // evita fallar por un doble clic o por dos personas aceptando a la vez).
  const statusChange = status && status !== existing.status ? status : undefined;
  if (statusChange && !canTransition(existing.status, statusChange)) {
    return NextResponse.json(
      { error: transitionError(existing.status, statusChange) },
      { status: 409 }
    );
  }

  let newDriverName: string | null = null;
  if (driverId) {
    if (existing.orderType !== "DELIVERY") {
      return NextResponse.json(
        { error: "Solo los pedidos de envío llevan repartidor." },
        { status: 400 }
      );
    }
    const driver = await prisma.driver.findFirst({
      where: { id: driverId, tenantId },
    });
    if (!driver) {
      return NextResponse.json(
        { error: "El repartidor no existe." },
        { status: 400 }
      );
    }
    newDriverName = driver.name;
  }

  if (markPaid) {
    if (!existing.payment) {
      return NextResponse.json(
        { error: "El pedido no tiene un pago asociado." },
        { status: 400 }
      );
    }
    // Efectivo, transferencia y Mercado Pago (por alias) los confirma el local
    // a mano: ninguno de los tres tiene confirmación automática.
  }

  try {
    const order = await prisma.$transaction(async (tx) => {
      const data = {
        ...(statusChange ? { status: statusChange } : {}),
        ...(statusChange === "DELIVERED" ? { deliveredAt: new Date() } : {}),
        ...(driverId !== undefined ? { driverId } : {}),
        ...(extraDelayMinutes !== undefined ? { extraDelayMinutes } : {}),
        // El motivo solo se guarda junto con la cancelación.
        ...(statusChange === "CANCELLED" ? { cancelReason } : {}),
      };
      if (Object.keys(data).length > 0) {
        // Si cambia el estado, el UPDATE exige que siga en el estado leído: así
        // dos cambios simultáneos no se pisan.
        const res = await tx.order.updateMany({
          where: {
            id: params.id,
            tenantId,
            ...(statusChange ? { status: existing.status } : {}),
          },
          data,
        });
        if (res.count === 0) throw new OrderChangedError();
      }
      // Un pedido cancelado no consumió el cupón: se libera para que el cliente
      // pueda volver a usarlo y no se descuente del tope del cupón.
      if (statusChange === "CANCELLED") {
        await tx.couponRedemption.deleteMany({ where: { orderId: params.id } });
        // Igual con un beneficio de fidelización: vuelve a estar disponible.
        await releaseOrderReward(tx, params.id, tenantId);
      }
      // Solo si todavía no estaba cobrado: con dos pedidos de cobro simultáneos, uno solo pasa de
      // pendiente a confirmado y es el único que queda en la auditoría.
      let paidNow = false;
      if (markPaid) {
        const paid = await tx.payment.updateMany({
          where: { orderId: params.id, status: { not: "CONFIRMED" } },
          data: { status: "CONFIRMED" },
        });
        paidNow = paid.count > 0;
      }
      // Auditoría: quién hizo cada cambio, en la misma transacción que el cambio.
      const actor = getActor(request);
      const base = {
        tenantId,
        actor,
        entityType: "ORDER" as const,
        entityId: params.id,
        entityLabel: `Pedido #${existing.number}`,
      };
      if (statusChange === "CANCELLED") {
        await recordAudit(tx, {
          ...base,
          action: "ORDER_CANCELLED",
          before: { status: existing.status },
          after: { status: statusChange },
          reason: cancelReason,
        });
      } else if (statusChange) {
        await recordAudit(tx, {
          ...base,
          action: "ORDER_STATUS",
          before: { status: existing.status },
          after: { status: statusChange },
        });
      }
      if (paidNow && existing.payment) {
        await recordAudit(tx, {
          ...base,
          action: "ORDER_PAID",
          before: { paymentStatus: existing.payment.status },
          after: {
            paymentStatus: "CONFIRMED",
            provider: existing.payment.provider,
            amount: existing.payment.amount,
          },
        });
      }
      if (driverId !== undefined && driverId !== existing.driverId) {
        await recordAudit(tx, {
          ...base,
          action: "ORDER_DRIVER",
          before: { driver: existing.driver?.name ?? null },
          after: { driver: newDriverName },
        });
      }
      if (extraDelayMinutes !== undefined && extraDelayMinutes !== existing.extraDelayMinutes) {
        await recordAudit(tx, {
          ...base,
          action: "ORDER_DELAY",
          before: { extraDelayMinutes: existing.extraDelayMinutes },
          after: { extraDelayMinutes },
        });
      }
      return tx.order.findUniqueOrThrow({
        where: { id: params.id },
        include: orderInclude,
      });
    });

    // Aviso automático por WhatsApp SOLO en la transición a Confirmado (no si
    // ya estaba confirmado, para no re-enviar). Nunca hace fallar el PATCH: si
    // el envío falla, el cambio de estado ya quedó guardado igual. `waitUntil`
    // (no `await`) para no hacerle esperar a quien tocó "Aceptar" el viaje de
    // ida y vuelta a la API de WhatsApp — Vercel mantiene la función viva
    // hasta que esta promesa termina aunque la respuesta ya haya salido, así
    // que el envío no se pierde (a diferencia de un fire-and-forget común).
    if (statusChange === "CONFIRMED") {
      waitUntil(
        (async () => {
          const tenant = await prisma.tenant.findUnique({
            where: { id: tenantId },
            select: { slug: true, settings: { select: { storeName: true } } },
          });
          await notifyOrderConfirmed(
            {
              id: order.id,
              customerFirstName: order.customerFirstName,
              customerPhone: order.customerPhone,
            },
            tenant?.settings?.storeName ?? "el local",
            tenant?.slug ?? "rowlys"
          );
        })().catch((err) => {
          console.error("WhatsApp: aviso de confirmación falló:", err);
        })
      );
    }

    // Stock: al pasar a Entregado se descuentan los insumos de la receta. Va con
    // `waitUntil` (después de responder): la cocina no espera ese trabajo y un
    // problema de stock nunca frena una entrega — si falla, queda pendiente y se
    // reintenta en la próxima entrega.
    if (statusChange === "DELIVERED") {
      waitUntil(applyStockAfterDelivery(order.id, tenantId));
      // Fidelización: suma el pedido al progreso del cliente (si el local tiene la
      // integración). Mismo criterio: aparte, sin frenar la entrega.
      waitUntil(applyLoyaltyAfterDelivery(order.id, tenantId));
    }

    // Push del navegador: SOLO en la transición a "Listo" (a pedido explícito
    // del usuario). Mismo criterio que WhatsApp arriba: `waitUntil` en vez de
    // `await` para no bloquear la respuesta con el envío a los servicios de
    // push de Apple/Google.
    if (statusChange === "READY") {
      waitUntil(
        notifyOrderReady(order.id, order.orderType, tenantId).catch((err) => {
          console.error("Push: aviso de 'listo' falló:", err);
        })
      );
    }

    return NextResponse.json(order);
  } catch (err) {
    if (err instanceof OrderChangedError) {
      return NextResponse.json(
        { error: "El pedido cambió mientras lo modificabas. Se actualiza la pantalla." },
        { status: 409 }
      );
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      return NextResponse.json(
        { error: "El pedido no existe." },
        { status: 404 }
      );
    }
    throw err;
  }
}
