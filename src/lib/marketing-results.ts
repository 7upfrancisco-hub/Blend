import { prisma } from "@/lib/prisma";
import {
  ATTRIBUTION_NOTE,
  type CampaignResultsDTO,
} from "@/lib/marketing-campaigns-shared";
import type { ExclusionReason } from "@/lib/marketing-segments-shared";

// Resultados de las campañas de Blend Marketing. Solo server. Todo va acotado al `tenantId`.
//
// Reglas de medición:
//  - "Enviado" (el proveedor aceptó el mensaje), "entregado" (el proveedor confirmó la entrega) y
//    "compró" son cosas distintas y se cuentan por separado. No se inventan aperturas ni clics.
//  - Una venta se atribuye a la campaña solo si el pedido usó el cupón personal que ella emitió y el
//    pedido fue ENTREGADO. Cada canje es de un solo pedido, así que una venta nunca se cuenta dos
//    veces. Un pedido cancelado no es conversión ni ingreso (además, cancelarlo libera el canje).
//  - Es venta atribuida, no incremental: no se sabe cuánto habría comprado ese cliente sin la campaña.
//  - No se calcula ROI: faltan los costos de mensajería y el margen.

const IN_PROGRESS = ["PENDING", "CONFIRMED", "IN_PROGRESS", "READY"];

export async function getCampaignResults(
  tenantId: string,
  campaignId: string
): Promise<CampaignResultsDTO | null> {
  const campaign = await prisma.marketingCampaign.findFirst({
    where: { id: campaignId, tenantId },
    select: { id: true, status: true, frozenAt: true },
  });
  if (!campaign) return null;

  const [recipients, messages, coupons] = await Promise.all([
    prisma.marketingCampaignRecipient.findMany({
      where: { campaignId, tenantId },
      select: { eligible: true, exclusionReason: true },
    }),
    prisma.marketingMessage.findMany({
      where: { campaignId, tenantId },
      select: { status: true, skipReason: true },
    }),
    prisma.coupon.findMany({
      where: { campaignId, tenantId },
      select: {
        id: true,
        redemptions: { select: { discountAmount: true, order: { select: { status: true, total: true } } } },
      },
    }),
  ]);

  const reasons: Partial<Record<ExclusionReason, number>> = {};
  for (const r of recipients) {
    if (!r.eligible && r.exclusionReason) {
      const key = r.exclusionReason as ExclusionReason;
      reasons[key] = (reasons[key] ?? 0) + 1;
    }
  }

  const count = (status: string) => messages.filter((m) => m.status === status).length;
  const skippedReasons: Record<string, number> = {};
  for (const m of messages) {
    if (m.status === "SKIPPED") {
      const key = m.skipReason ?? "otro";
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
    }
  }

  let completed = 0;
  let inProgress = 0;
  let attributed = 0;
  let discountGiven = 0;
  for (const coupon of coupons) {
    for (const redemption of coupon.redemptions) {
      const order = redemption.order;
      if (!order) continue;
      if (order.status === "DELIVERED") {
        completed++;
        attributed += order.total;
        discountGiven += redemption.discountAmount;
      } else if (IN_PROGRESS.includes(order.status)) {
        inProgress++;
      }
      // CANCELLED: no cuenta en nada.
    }
  }

  return {
    campaignId,
    status: campaign.status,
    frozen: campaign.frozenAt !== null,
    recipients: {
      total: recipients.length,
      eligible: recipients.filter((r) => r.eligible).length,
      excluded: recipients.filter((r) => !r.eligible).length,
      reasons,
    },
    messages: {
      queued: count("QUEUED"),
      sent: count("SENT") + count("DELIVERED"),
      delivered: count("DELIVERED"),
      failed: count("FAILED"),
      skipped: count("SKIPPED"),
      skippedReasons,
    },
    coupons: { issued: coupons.length, redeemed: completed + inProgress },
    orders: { completed, inProgress },
    revenue: { attributed: Math.round(attributed), discountGiven: Math.round(discountGiven) },
    attribution: ATTRIBUTION_NOTE,
  };
}

// Totales de todas las campañas del local, para el Resumen.
export async function getResultsTotals(tenantId: string): Promise<{
  sent: number;
  delivered: number;
  orders: number;
  revenue: number;
  discountGiven: number;
}> {
  const [byStatus, redemptions] = await Promise.all([
    prisma.marketingMessage.groupBy({ by: ["status"], where: { tenantId }, _count: { _all: true } }),
    prisma.couponRedemption.findMany({
      where: { coupon: { tenantId, campaignId: { not: null } }, order: { status: "DELIVERED" } },
      select: { discountAmount: true, order: { select: { total: true } } },
    }),
  ]);
  const n = (status: string) => byStatus.find((r) => r.status === status)?._count._all ?? 0;
  return {
    sent: n("SENT") + n("DELIVERED"),
    delivered: n("DELIVERED"),
    orders: redemptions.length,
    revenue: Math.round(redemptions.reduce((s, r) => s + (r.order?.total ?? 0), 0)),
    discountGiven: Math.round(redemptions.reduce((s, r) => s + r.discountAmount, 0)),
  };
}
