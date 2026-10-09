import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { computeCharge, invoiceInclude, serializeInvoice } from "@/lib/billing";

export const dynamic = "force-dynamic";

const patchSchema = z.discriminatedUnion("action", [
  // Registrar el cobro (a mano: Blend no recibe los pagos por sistema).
  z.object({
    action: z.literal("pay"),
    paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida."),
    paymentMethod: z.enum(["BANK_TRANSFER", "CASH", "MP", "OTHER"]),
    paymentNote: z.string().trim().max(500).nullable().optional(),
  }),
  // Deshacer un "pagada" cargado por error.
  z.object({ action: z.literal("unpay") }),
  // Volver a contar pedidos y aplicar la escala actual (solo pendientes).
  z.object({ action: z.literal("recalculate") }),
]);

const include = invoiceInclude;

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  const invoice = await prisma.invoice.findUnique({
    where: { id: params.id },
    include: { tenant: { select: { id: true, billingStartsAt: true } } },
  });
  if (!invoice) {
    return NextResponse.json({ error: "La factura no existe." }, { status: 404 });
  }

  const body = parsed.data;
  let updated;

  if (body.action === "pay") {
    // Mediodía de Argentina, para que la fecha no se corra de día por zona horaria.
    const paidAt = new Date(`${body.paidAt}T12:00:00-03:00`);
    updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: "PAID",
        paidAt,
        paymentMethod: body.paymentMethod,
        paymentNote: body.paymentNote || null,
      },
      include,
    });
  } else if (body.action === "unpay") {
    updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "PENDING", paidAt: null, paymentMethod: null, paymentNote: null },
      include,
    });
  } else {
    if (invoice.status === "PAID") {
      return NextResponse.json(
        { error: "No se puede recalcular una factura ya pagada." },
        { status: 409 }
      );
    }
    const charge = await computeCharge(invoice.tenant, invoice.period);
    if (!charge) {
      return NextResponse.json(
        { error: "No hay una escala de precios cargada." },
        { status: 409 }
      );
    }
    // Las líneas de integraciones se vuelven a calcular junto con el plan.
    updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        orderCount: charge.orderCount,
        planName: charge.planName,
        planMaxOrders: charge.planMaxOrders,
        total: charge.total,
        lines: {
          deleteMany: {},
          create: charge.lines.map((l) => ({ ...l, kind: "INTEGRATION" })),
        },
      },
      include,
    });
  }

  return NextResponse.json(serializeInvoice(updated));
}
