import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  computeCharge,
  ensureInvoices,
  getCustomTiers,
  getGeneralTiers,
  normalizeBillingStart,
  periodOf,
  replaceTiers,
  serializeInvoice,
  tiersSchema,
} from "@/lib/billing";

export const dynamic = "force-dynamic";

// Facturación de un local desde su ficha en /blend-admin (Fase 33): desde
// cuándo se le cobra, si tiene escala propia, lo que va del mes y sus
// facturas.
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: params.id },
    select: { id: true, billingStartsAt: true },
  });
  if (!tenant) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }

  await ensureInvoices(tenant.id);

  const [customTiers, generalTiers, invoices, current] = await Promise.all([
    getCustomTiers(tenant.id),
    getGeneralTiers(),
    prisma.invoice.findMany({
      where: { tenantId: tenant.id },
      orderBy: { period: "desc" },
      include: { tenant: { select: { name: true, slug: true } } },
    }),
    tenant.billingStartsAt ? computeCharge(tenant, periodOf(new Date())) : null,
  ]);

  return NextResponse.json({
    billingStartsAt: tenant.billingStartsAt?.toISOString() ?? null,
    customTiers: customTiers.length > 0 ? customTiers : null,
    generalTiers,
    current,
    invoices: invoices.map(serializeInvoice),
  });
}

const putSchema = z.object({
  // "YYYY-MM-DD" (se lleva al día 1 del mes, o del siguiente si no es día 1)
  // o null para dejar de facturarle (no borra facturas ya emitidas).
  billingStartsAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.")
    .nullable(),
  // null = usa la escala general.
  customTiers: tiersSchema.nullable(),
});

export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const exists = await prisma.tenant.findUnique({ where: { id: params.id } });
  if (!exists) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }

  const { billingStartsAt, customTiers } = parsed.data;
  await prisma.tenant.update({
    where: { id: params.id },
    data: {
      // Se factura por meses completos: se guarda el día 1 del mes (00:00 de
      // Argentina) desde el que se cobra.
      billingStartsAt: billingStartsAt
        ? normalizeBillingStart(new Date(`${billingStartsAt}T00:00:00-03:00`))
        : null,
    },
  });
  if (customTiers) {
    await replaceTiers(params.id, customTiers);
  } else {
    await prisma.billingTier.deleteMany({ where: { tenantId: params.id } });
  }
  return NextResponse.json({ ok: true });
}
