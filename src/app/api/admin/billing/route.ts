import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import {
  computeCharge,
  ensureInvoices,
  firstBillablePeriod,
  getBillingSettings,
  getEffectiveTiers,
  invoiceInclude,
  periodBounds,
  periodOf,
  serializeInvoice,
} from "@/lib/billing";

export const dynamic = "force-dynamic";

// "Mis facturas" del local (Fase 33): lo que le debe a Blend, lo que va del
// mes, la fecha de la próxima factura, su escala y el historial. Solo
// lectura — el pago lo registra Blend desde el super-admin.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, billingStartsAt: true },
  });
  if (!tenant) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }

  // Local sin facturación activada: igual puede tener facturas viejas.
  if (tenant.billingStartsAt) await ensureInvoices(tenant.id);

  const currentPeriod = periodOf(new Date());
  const [invoices, settings, { tiers }, current] = await Promise.all([
    prisma.invoice.findMany({
      where: { tenantId },
      orderBy: { period: "desc" },
      include: invoiceInclude,
    }),
    getBillingSettings(),
    getEffectiveTiers(tenantId),
    tenant.billingStartsAt ? computeCharge(tenant, currentPeriod) : null,
  ]);

  const rows = invoices.map(serializeInvoice);
  const pending = rows.filter((i) => i.status === "PENDING");

  return NextResponse.json({
    tenantName: tenant.name,
    active: !!tenant.billingStartsAt,
    balanceDue: pending.reduce((s, i) => s + i.total, 0),
    pendingCount: pending.length,
    currentPeriod,
    current,
    billingStartsAt: tenant.billingStartsAt?.toISOString() ?? null,
    // La próxima factura a emitir: la del mes en curso, o si está en prueba
    // gratuita, la del primer mes que se le cobra. Sale el día 1 del mes
    // siguiente.
    nextInvoiceAt: tenant.billingStartsAt
      ? periodBounds(
          [currentPeriod, firstBillablePeriod(tenant.billingStartsAt)!].sort()[1]
        ).end.toISOString()
      : null,
    tiers,
    paymentInfo: settings.paymentInfo,
    invoices: rows,
  });
}
