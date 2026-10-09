import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { activateIntegration, deactivateIntegration, ensureCatalog } from "@/lib/integrations";
import { isIntegrationKey } from "@/lib/integrations-shared";
import { periodLabel } from "@/lib/billing-shared";
import { periodOf } from "@/lib/billing";

export const dynamic = "force-dynamic";

const bodySchema = z.discriminatedUnion("action", [
  // Confirmar una solicitud, activarla directamente o editar las condiciones
  // de cobro de una que ya está activa.
  z.object({
    action: z.literal("activate"),
    // "YYYY-MM-DD": primer mes que se cobra (se lleva al día 1). null = no se
    // cobra. Sin el campo = dejar el que tenga (o el mes siguiente la primera vez).
    billingStartsAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.")
      .nullable()
      .optional(),
    // Precio propio de este local. null = el del catálogo. Sin el campo = dejar.
    priceOverride: z.number().min(0).max(100_000_000).nullable().optional(),
  }),
  // Dar de baja una activa, o rechazar una solicitud.
  z.object({ action: z.literal("deactivate") }),
]);

// Blend cambia el estado de una integración en un local (Fase 34). Al local le
// llega un aviso en la campanita cuando se la activan o se la rechazan/dan de baja.
export async function POST(
  request: Request,
  { params }: { params: { id: string; key: string } }
) {
  if (!isIntegrationKey(params.key)) {
    return NextResponse.json({ error: "Esa integración no existe." }, { status: 404 });
  }
  const key = params.key;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: params.id },
    select: { id: true },
  });
  if (!tenant) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }
  const where = { tenantId_integrationKey: { tenantId: tenant.id, integrationKey: key } };
  const before = await prisma.tenantIntegration.findUnique({ where, select: { status: true } });
  await ensureCatalog();
  const name =
    (await prisma.integration.findUnique({ where: { key }, select: { name: true } }))?.name ??
    key;

  if (parsed.data.action === "activate") {
    const { billingStartsAt, priceOverride } = parsed.data;
    const result = await activateIntegration(tenant.id, key, {
      billingStartsAt:
        billingStartsAt === undefined
          ? undefined
          : billingStartsAt === null
            ? null
            : new Date(`${billingStartsAt}T00:00:00-03:00`),
      priceOverride,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    // Aviso solo cuando pasa a estar activa (no al editar el cobro).
    if (before?.status !== "ACTIVE") {
      const row = await prisma.tenantIntegration.findUnique({
        where,
        select: { billingStartsAt: true },
      });
      const from = row?.billingStartsAt;
      const when = !from
        ? "Sin costo."
        : from.getTime() > Date.now()
          ? `Es gratis hasta fin de ${periodLabel(periodOf(new Date(from.getTime() - 1)))}; se empieza a cobrar en ${periodLabel(periodOf(from))}.`
          : "Se suma a tu factura mensual.";
      await prisma.announcement.create({
        data: {
          tenantId: tenant.id,
          auto: true,
          body: `Ya tenés activa la integración "${name}". ${when}`,
        },
      });
    }
    return NextResponse.json({ ok: true });
  }

  const result = await deactivateIntegration(tenant.id, key);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  await prisma.announcement.create({
    data: {
      tenantId: tenant.id,
      auto: true,
      body: result.data.wasActive
        ? `Se dio de baja la integración "${name}". El mes en curso se factura completo.`
        : `Por ahora no pudimos activar la integración "${name}" que pediste. Escribinos por el asistente y lo vemos.`,
    },
  });
  return NextResponse.json({ ok: true });
}
