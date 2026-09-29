import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  addMonths,
  computeCharge,
  ensureInvoices,
  periodOf,
  serializeInvoice,
} from "@/lib/billing";

export const dynamic = "force-dynamic";

// Todas las facturas de todos los locales (Fase 33), más lo que va del mes
// en curso de cada local que se factura (estimado, todavía sin factura).
// Antes de listar, genera las facturas que falten de meses ya cerrados.
export async function GET() {
  await ensureInvoices();

  const currentPeriod = periodOf(new Date());
  const [invoices, billedTenants] = await Promise.all([
    prisma.invoice.findMany({
      orderBy: [{ period: "desc" }, { number: "desc" }],
      include: { tenant: { select: { name: true, slug: true } } },
    }),
    prisma.tenant.findMany({
      where: { billingStartsAt: { not: null } },
      select: { id: true, name: true, slug: true, billingStartsAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const current = await Promise.all(
    billedTenants.map(async (t) => {
      const charge = await computeCharge(t, currentPeriod);
      return {
        tenantId: t.id,
        tenantName: t.name,
        tenantSlug: t.slug,
        billingStartsAt: t.billingStartsAt?.toISOString() ?? null,
        orderCount: charge?.orderCount ?? null,
        planName: charge?.planName ?? null,
        total: charge?.total ?? null,
      };
    })
  );

  const rows = invoices.map(serializeInvoice);
  const pending = rows.filter((i) => i.status === "PENDING");
  const lastPeriod = addMonths(currentPeriod, -1);

  return NextResponse.json({
    currentPeriod,
    invoices: rows,
    current,
    summary: {
      pendingTotal: pending.reduce((s, i) => s + i.total, 0),
      pendingCount: pending.length,
      lastPeriod,
      lastPeriodTotal: rows
        .filter((i) => i.period === lastPeriod)
        .reduce((s, i) => s + i.total, 0),
      currentEstimate: current.reduce((s, c) => s + (c.total ?? 0), 0),
    },
  });
}
