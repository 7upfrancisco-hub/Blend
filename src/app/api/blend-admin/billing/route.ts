import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  getBillingSettings,
  getGeneralTiers,
  replaceTiers,
  tiersSchema,
} from "@/lib/billing";

export const dynamic = "force-dynamic";

// Configuración general de facturación de Blend (Fase 33): los planes
// (abono mensual por cantidad de pedidos) de los locales sin planes propios, los días
// de vencimiento y los datos para pagarle a Blend.
export async function GET() {
  const [tiers, settings] = await Promise.all([
    getGeneralTiers(),
    getBillingSettings(),
  ]);
  return NextResponse.json({
    tiers,
    dueDays: settings.dueDays,
    paymentInfo: settings.paymentInfo,
  });
}

const putSchema = z.object({
  tiers: tiersSchema,
  dueDays: z.number().int().min(0).max(90),
  paymentInfo: z.string().trim().max(1000).nullable(),
});

// Los cambios de escala valen para las facturas que se generen de acá en
// adelante; las ya emitidas guardan su propio snapshot.
export async function PUT(request: Request) {
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const { tiers, dueDays, paymentInfo } = parsed.data;

  await replaceTiers(null, tiers);
  await prisma.billingSettings.upsert({
    where: { id: "default" },
    create: { id: "default", dueDays, paymentInfo: paymentInfo || null },
    update: { dueDays, paymentInfo: paymentInfo || null },
  });
  return NextResponse.json({ ok: true });
}
