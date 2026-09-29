import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { OrderStatus } from "@/types";

// Facturación de Blend a los locales (Fase 33). Solo server.
//
// Cada mes calendario (horario de Argentina) se le cobra a cada local un
// precio por pedido aceptado; el precio sale del tramo de la escala en el que
// cae el total de pedidos del mes, y se aplica a TODOS los pedidos del mes.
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
  minOrders: number;
  pricePerOrder: number;
}

// Validación de una escala que viene del panel: al menos un tramo, el
// primero desde 0, "desde" estrictamente creciente.
export const tiersSchema = z
  .array(
    z.object({
      minOrders: z.number().int().min(0),
      pricePerOrder: z.number().min(0),
    })
  )
  .min(1, "La escala tiene que tener al menos un tramo.")
  .superRefine((tiers, ctx) => {
    if (tiers[0]?.minOrders !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "El primer tramo tiene que arrancar en 0 pedidos.",
      });
    }
    for (let i = 1; i < tiers.length; i++) {
      if (tiers[i].minOrders <= tiers[i - 1].minOrders) {
        ctx.addIssue({
          code: "custom",
          message: "Cada tramo tiene que arrancar en más pedidos que el anterior.",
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

export async function getGeneralTiers(): Promise<Tier[]> {
  const rows = await prisma.billingTier.findMany({
    where: { tenantId: null },
    orderBy: { minOrders: "asc" },
  });
  return rows.map(({ minOrders, pricePerOrder }) => ({ minOrders, pricePerOrder }));
}

export async function getCustomTiers(tenantId: string): Promise<Tier[]> {
  const rows = await prisma.billingTier.findMany({
    where: { tenantId },
    orderBy: { minOrders: "asc" },
  });
  return rows.map(({ minOrders, pricePerOrder }) => ({ minOrders, pricePerOrder }));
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

// Tramo alcanzado: el de mayor "desde" que no supere la cantidad de pedidos.
export function pickTier(tiers: Tier[], orderCount: number): Tier | null {
  let picked: Tier | null = null;
  for (const t of tiers) {
    if (t.minOrders <= orderCount) picked = t;
  }
  return picked;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

// --- Cuenta de un mes -------------------------------------------------------

export interface PeriodCharge {
  period: string;
  orderCount: number;
  tierMinOrders: number;
  pricePerOrder: number;
  total: number;
}

// Pedidos facturables del local en el período, contando solo desde
// `billingStartsAt` si cae adentro del mes. null si el local no tiene
// escala aplicable (no hay general ni propia cargada).
export async function computeCharge(
  tenant: { id: string; billingStartsAt: Date | null },
  period: string,
  tiers?: Tier[]
): Promise<PeriodCharge | null> {
  const effective = tiers ?? (await getEffectiveTiers(tenant.id)).tiers;
  if (effective.length === 0) return null;

  const { start, end } = periodBounds(period);
  const from =
    tenant.billingStartsAt && tenant.billingStartsAt > start
      ? tenant.billingStartsAt
      : start;

  const orderCount =
    from >= end
      ? 0
      : await prisma.order.count({
          where: {
            tenantId: tenant.id,
            status: { in: BILLABLE_STATUSES },
            createdAt: { gte: from, lt: end },
          },
        });

  const tier = pickTier(effective, orderCount);
  if (!tier) return null;
  return {
    period,
    orderCount,
    tierMinOrders: tier.minOrders,
    pricePerOrder: tier.pricePerOrder,
    total: roundMoney(orderCount * tier.pricePerOrder),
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
    const first = periodOf(t.billingStartsAt!);
    let tiers: Tier[] | undefined;

    for (let p = first; p <= lastClosed; p = addMonths(p, 1)) {
      if (have.has(p)) continue;
      tiers ??= (await getEffectiveTiers(t.id)).tiers;
      const charge = await computeCharge(t, p, tiers);
      if (!charge) break; // sin escala cargada: no se puede facturar todavía

      const issuedAt = periodBounds(p).end;
      const dueAt = new Date(issuedAt.getTime() + dueDays * 24 * 60 * 60 * 1000);
      try {
        await prisma.invoice.create({
          data: { tenantId: t.id, ...charge, issuedAt, dueAt },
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

// Forma en la que viaja una factura a los paneles (y al PDF).
export function serializeInvoice(
  inv: Prisma.InvoiceGetPayload<{ include: { tenant: { select: { name: true; slug: true } } } }>
) {
  return {
    id: inv.id,
    number: inv.number,
    tenantId: inv.tenantId,
    tenantName: inv.tenant.name,
    tenantSlug: inv.tenant.slug,
    period: inv.period,
    orderCount: inv.orderCount,
    tierMinOrders: inv.tierMinOrders,
    pricePerOrder: inv.pricePerOrder,
    total: inv.total,
    status: inv.status,
    issuedAt: inv.issuedAt.toISOString(),
    dueAt: inv.dueAt.toISOString(),
    paidAt: inv.paidAt?.toISOString() ?? null,
    paymentMethod: inv.paymentMethod,
    paymentNote: inv.paymentNote,
  };
}
