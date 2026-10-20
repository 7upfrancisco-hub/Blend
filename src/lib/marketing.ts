import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import { emailConsentCounts } from "@/lib/marketing-consent";
import { getResultsTotals } from "@/lib/marketing-results";
import type { MarketingSummaryDTO } from "@/lib/marketing-shared";

// Blend Marketing (integración paga "marketing"). Solo server.
//
// Convierte los clientes y pedidos que Blend ya tiene en acciones comerciales
// medibles. Toda consulta va acotada al `tenantId` de la sesión.

export const MARKETING_KEY = "marketing" as const;

export async function isMarketingEnabled(tenantId: string): Promise<boolean> {
  return isIntegrationActive(tenantId, MARKETING_KEY);
}

// 409 y no 403: el cliente de la API trata cualquier 403 como "local desactivado"
// y manda al login.
export async function marketingGate(tenantId: string): Promise<NextResponse | null> {
  if (await isMarketingEnabled(tenantId)) return null;
  return NextResponse.json(
    { error: "La integración de Blend Marketing no está activa en este local." },
    { status: 409 }
  );
}

export async function getMarketingSummary(tenantId: string): Promise<MarketingSummaryDTO> {
  const [total, withEmail, consent, byStatus, results] = await Promise.all([
    prisma.customer.count({ where: { tenantId } }),
    prisma.customer.count({ where: { tenantId, email: { not: null }, NOT: { email: "" } } }),
    emailConsentCounts(tenantId),
    prisma.marketingCampaign.groupBy({ by: ["status"], where: { tenantId }, _count: { _all: true } }),
    getResultsTotals(tenantId),
  ]);
  const count = (status: string) => byStatus.find((r) => r.status === status)?._count._all ?? 0;
  const all = byStatus.reduce((sum, r) => sum + r._count._all, 0);
  const campaigns = {
    total: all,
    drafts: count("DRAFT"),
    cancelled: count("CANCELLED"),
    other: all - count("DRAFT") - count("CANCELLED"),
  };
  return { customers: { total, withEmail }, consent, campaigns, results, generatedAt: new Date().toISOString() };
}
