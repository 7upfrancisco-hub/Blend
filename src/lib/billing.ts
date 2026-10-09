import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { OrderStatus } from "@/types";

// Facturación de Blend a los locales (Fase 33). Solo server.
//
// Cada mes calendario (horario de Argentina) se le cobra a cada local el
// abono fijo del plan que le corresponde según la cantidad de pedidos
// aceptados del mes (ej. hasta 200 → BLEND START $45.000). No hay precio por
// pedido.
//
// No hay cron: las facturas de meses ya cerrados se generan "a demanda" la
// primera vez que alguien (el super-admin o el propio local) abre una
// pantalla de facturación — ver `ensureInvoices`. La fecha de emisión se
// guarda igual como el día 1 del mes siguiente, no como el momento en que se
// generó la fila.

// Mismo criterio de "facturable" que /api/blend-admin/tenants: pedidos que el
// local aceptó (ni pendientes, ni cancelados/rechazados).
export const BILLABLE_STATUSES: OrderStatus[] = [
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "DELIVERED",
];

const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface Tier {
  name: string;
  // Tope de pedidos del mes (inclusive); null = sin límite (último plan).
  maxOrders: number | null;
  price: number;
}

// Validación de una escala que viene del panel: al menos un plan, topes
// estrictamente crecientes y el último sin límite (así cualquier cantidad de
// pedidos cae en algún plan).
export const tiersSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1, "Cada plan tiene que tener un nombre.").max(60),
      maxOrders: z.number().int().min(1).nullable(),
      price: z.number().min(0),
    })
  )
  .min(1, "La escala tiene que tener al menos un plan.")
  .superRefine((tiers, ctx) => {
    const last = tiers.length - 1;
    if (tiers[last].maxOrders !== null) {
      ctx.addIssue({
        code: "custom",
        message: "El último plan tiene que ser sin límite de pedidos.",
      });
    }
    for (let i = 0; i < last; i++) {
      const max = tiers[i].maxOrders;
      const prev = i > 0 ? tiers[i - 1].maxOrders : 0;
      if (max === null || prev === null || max <= prev) {
        ctx.addIssue({
          code: "custom",
          message:
            "Cada plan (salvo el último) necesita un tope de pedidos mayor que el anterior.",
        });
        break;
      }
    }
  });

// --- Períodos ("YYYY-MM", mes calendario en Argentina) ----------------------

export function periodOf(d: Date): string {
  const shifted = new Date(d.getTime() - AR_OFFSET_MS);
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${m}`;
}

export function addMonths(period: string, delta: number): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Inicio (inclusive) y fin (exclusivo) del mes: medianoche de Argentina = 03:00 UTC.
export function periodBounds(period: string): { start: Date; end: Date } {
  const [y, m] = period.split("-").map(Number);
  return {
    start: new Date(Date.UTC(y, m - 1, 1, 3, 0, 0)),
    end: new Date(Date.UTC(y, m, 1, 3, 0, 0)),
  };
}

// --- Escala -----------------------------------------------------------------

// Orden por tope creciente, con el plan sin límite al final.
function toTiers(
  rows: { name: string; maxOrders: number | null; price: number }[]
): Tier[] {
  return rows
    .map(({ name, maxOrders, price }) => ({ name, maxOrders, price }))
    .sort((a, b) => (a.maxOrders ?? Infinity) - (b.maxOrders ?? Infinity));
}

export async function getGeneralTiers(): Promise<Tier[]> {
  return toTiers(await prisma.billingTier.findMany({ where: { tenantId: null } }));
}

export async function getCustomTiers(tenantId: string): Promise<Tier[]> {
  return toTiers(await prisma.billingTier.findMany({ where: { tenantId } }));
}

// Escala que se le aplica al local: la propia si tiene, si no la general.
export async function getEffectiveTiers(
  tenantId: string
): Promise<{ tiers: Tier[]; custom: boolean }> {
  const custom = await getCustomTiers(tenantId);
  if (custom.length > 0) return { tiers: custom, custom: true };
  return { tiers: await getGeneralTiers(), custom: false };
}

// Reemplaza entera una escala (general si tenantId es null).
export async function replaceTiers(
  tenantId: string | null,
  tiers: Tier[]
): Promise<void> {
  await prisma.$transaction([
    prisma.billingTier.deleteMany({ where: { tenantId } }),
    prisma.billingTier.createMany({
      data: tiers.map((t) => ({ ...t, tenantId })),
    }),
  ]);
}

// Plan que corresponde: el primero cuyo tope cubre los pedidos del mes (la
// escala viene ordenada por tope). Si ninguno lo cubre, el último.
export function pickTier(tiers: Tier[], orderCount: number): Tier | null {
  if (tiers.length === 0) return null;
  return (
    tiers.find((t) => t.maxOrders === null || orderCount <= t.maxOrders) ??
    tiers[tiers.length - 1]
  );
}

// --- Cuenta de un mes -------------------------------------------------------

// La facturación va siempre por meses calendario completos (del 1 al último
// día). Cualquier fecha de inicio se lleva al día 1 del mes (si ya es día 1)
// o del mes siguiente: los días sueltos antes de ese día 1 son gratis.
export function normalizeBillingStart(d: Date): Date {
  const period = periodOf(d);
  const { start } = periodBounds(period);
  return d.getTime() === start.getTime() ? start : periodBounds(addMonths(period, 1)).start;
}

// Primer mes que se le factura al local ("YYYY-MM"), o null si no tiene
// facturación.
export function firstBillablePeriod(billingStartsAt: Date | null): string | null {
  return billingStartsAt ? periodOf(normalizeBillingStart(billingStartsAt)) : null;
}

export function isBillablePeriod(billingStartsAt: Date | null, period: string): boolean {
  const first = firstBillablePeriod(billingStartsAt);
  return first !== null && period >= first;
}

// Pedidos que cuentan para la factura de un mes: los aceptados por el local
// (ni pendientes, ni cancelados/rechazados) creados dentro del mes.
export function billableOrdersWhere(tenantId: string, period: string) {
  const { start, end } = periodBounds(period);
  return {
    tenantId,
    status: { in: BILLABLE_STATUSES },
    createdAt: { gte: start, lt: end },
  };
}

// Detalle de los pedidos procesados de una factura (para el informe PDF).
export async function listBillableOrders(tenantId: string, period: string) {
  const rows = await prisma.order.findMany({
    where: billableOrdersWhere(tenantId, period),
    orderBy: { createdAt: "asc" },
    select: {
      number: true,
      createdAt: true,
      orderType: true,
      customerFirstName: true,
      customerLastName: true,
      total: true,
    },
  });
  return rows.map((o) => ({
    number: o.number,
    createdAt: o.createdAt.toISOString(),
    orderType: o.orderType,
    customer: `${o.customerFirstName} ${o.customerLastName}`.trim(),
    total: o.total,
  }));
}

export interface ChargeLine {
  integrationKey: string;
  description: string;
  amount: number;
}

export interface PeriodCharge {
  period: string;
  orderCount: number;
  planName: string;
  planMaxOrders: number | null;
  // Líneas extra (integraciones pagas) y total = abono del plan + esas líneas.
  lines: ChargeLine[];
  total: number;
}

// Líneas de integraciones pagas que se le cobran al local en un mes. Un mes se
// cobra ENTERO si la integración estuvo activa algún día de ese mes (aunque la
// hayan dado de baja a mitad) y ya pasó su prueba gratuita (billingStartsAt =
// primer mes que se cobra). Las pedidas y no confirmadas, y las de precio 0, no
// generan línea.
export async function integrationLinesFor(
  tenantId: string,
  period: string
): Promise<ChargeLine[]> {
  const { start, end } = periodBounds(period);
  const rows = await prisma.tenantIntegration.findMany({
    where: {
      tenantId,
      activeFrom: { not: null, lt: end },
      OR: [{ activeUntil: null }, { activeUntil: { gte: start } }],
      billingStartsAt: { not: null },
    },
    include: { integration: { select: { name: true, price: true } } },
    orderBy: { createdAt: "asc" },
  });
  const lines: ChargeLine[] = [];
  for (const r of rows) {
    if (!isBillablePeriod(r.billingStartsAt, period)) continue;
    const amount = r.priceOverride ?? r.integration.price;
    if (!(amount > 0)) continue;
    lines.push({
      integrationKey: r.integrationKey,
      description: `${r.integration.name} - integración`,
      amount,
    });
  }
  return lines;
}

// Pedidos facturables del local en el período (contando solo desde
// `billingStartsAt` si cae adentro del mes) y el plan que le toca, más las
// integraciones pagas del mes. null si el local no tiene escala aplicable (no
// hay general ni propia cargada).
export async function computeCharge(
  tenant: { id: string; billingStartsAt: Date | null },
  period: string,
  tiers?: Tier[]
): Promise<PeriodCharge | null> {
  const effective = tiers ?? (await getEffectiveTiers(tenant.id)).tiers;
  if (effective.length === 0) return null;

  // Se factura por meses completos: un mes que arranca antes del primer mes
  // facturable (prueba gratuita, o local sin facturación) no se cobra.
  if (!isBillablePeriod(tenant.billingStartsAt, period)) return null;

  const [orderCount, lines] = await Promise.all([
    prisma.order.count({ where: billableOrdersWhere(tenant.id, period) }),
    integrationLinesFor(tenant.id, period),
  ]);

  const tier = pickTier(effective, orderCount);
  if (!tier) return null;
  return {
    period,
    orderCount,
    planName: tier.name,
    planMaxOrders: tier.maxOrders,
    lines,
    total: tier.price + lines.reduce((s, l) => s + l.amount, 0),
  };
}

export async function getBillingSettings() {
  return (
    (await prisma.billingSettings.findUnique({ where: { id: "default" } })) ?? {
      id: "default",
      dueDays: 10,
      paymentInfo: null,
      updatedAt: new Date(),
    }
  );
}

// Genera las facturas que falten de meses YA CERRADOS, para un local o para
// todos. Idempotente: el @@unique([tenantId, period]) evita duplicados aunque
// dos pantallas lo disparen a la vez.
export async function ensureInvoices(tenantId?: string): Promise<void> {
  const tenants = await prisma.tenant.findMany({
    where: {
      billingStartsAt: { not: null },
      ...(tenantId ? { id: tenantId } : {}),
    },
    select: {
      id: true,
      billingStartsAt: true,
      invoices: { select: { period: true } },
    },
  });
  if (tenants.length === 0) return;

  const lastClosed = addMonths(periodOf(new Date()), -1);
  const { dueDays } = await getBillingSettings();

  for (const t of tenants) {
    const have = new Set(t.invoices.map((i) => i.period));
    const first = firstBillablePeriod(t.billingStartsAt)!;
    let tiers: Tier[] | undefined;

    for (let p = first; p <= lastClosed; p = addMonths(p, 1)) {
      if (have.has(p)) continue;
      tiers ??= (await getEffectiveTiers(t.id)).tiers;
      const charge = await computeCharge(t, p, tiers);
      if (!charge) break; // sin escala cargada: no se puede facturar todavía

      const issuedAt = periodBounds(p).end;
      const dueAt = new Date(issuedAt.getTime() + dueDays * 24 * 60 * 60 * 1000);
      try {
        const { lines, ...rest } = charge;
        await prisma.invoice.create({
          data: {
            tenantId: t.id,
            ...rest,
            issuedAt,
            dueAt,
            lines: { create: lines.map((l) => ({ ...l, kind: "INTEGRATION" })) },
          },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002"
        ) {
          continue; // la generó otro request en paralelo
        }
        throw err;
      }
    }
  }
}

// Qué traer de la base para poder serializar una factura.
export const invoiceInclude = {
  tenant: { select: { name: true, slug: true } },
  lines: { orderBy: { id: "asc" } },
} satisfies Prisma.InvoiceInclude;

// Forma en la que viaja una factura a los paneles (y al PDF).
export function serializeInvoice(
  inv: Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>
) {
  const linesTotal = inv.lines.reduce((s, l) => s + l.amount, 0);
  return {
    id: inv.id,
    number: inv.number,
    tenantId: inv.tenantId,
    tenantName: inv.tenant.name,
    tenantSlug: inv.tenant.slug,
    period: inv.period,
    orderCount: inv.orderCount,
    planName: inv.planName,
    planMaxOrders: inv.planMaxOrders,
    // Abono del plan (el total menos las integraciones) y esas líneas.
    planAmount: inv.total - linesTotal,
    lines: inv.lines.map((l) => ({ description: l.description, amount: l.amount })),
    total: inv.total,
    status: inv.status,
    issuedAt: inv.issuedAt.toISOString(),
    dueAt: inv.dueAt.toISOString(),
    paidAt: inv.paidAt?.toISOString() ?? null,
    paymentMethod: inv.paymentMethod,
    paymentNote: inv.paymentNote,
  };
}
