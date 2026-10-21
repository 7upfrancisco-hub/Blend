import { prisma } from "@/lib/prisma";
import { rewardState } from "@/lib/loyalty";
import {
  isSurpriseEnabled,
  parsePrizes,
  toConfig,
  toEligibility,
} from "@/lib/loyalty-surprise";
import { isOrderEligible } from "@/lib/loyalty-surprise-engine";
import type {
  LoyaltySurpriseDTO,
  OrderSurpriseDTO,
  OrderSurprisePendingDTO,
  PublicSurpriseDTO,
  SurpriseEntryRowDTO,
} from "@/lib/loyalty-surprise-shared";

// Consultas de las Sorpresas: lo que ve el panel del local y lo que ve el cliente. Solo server.

const D2 = (n: number) => Math.round(n * 100) / 100;

// --- Panel del local ------------------------------------------------------------------------

export async function listSurprises(tenantId: string): Promise<LoyaltySurpriseDTO[]> {
  const surprises = await prisma.loyaltySurprise.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
  if (surprises.length === 0) return [];
  const ids = surprises.map((s) => s.id);
  const [rewards, blocked] = await Promise.all([
    prisma.loyaltyReward.groupBy({
      by: ["surpriseId", "status"],
      where: { surpriseId: { in: ids } },
      _count: { _all: true },
      _sum: { saleAmount: true, discountAmount: true },
    }),
    prisma.loyaltySurpriseEntry.groupBy({
      by: ["surpriseId"],
      where: { surpriseId: { in: ids }, outcome: "BLOCKED" },
      _count: { _all: true },
    }),
  ]);
  return surprises.map((s) => {
    const mine = rewards.filter((r) => r.surpriseId === s.id);
    const total = mine.reduce((sum, r) => sum + r._count._all, 0);
    const cancelled = mine.find((r) => r.status === "CANCELLED")?._count._all ?? 0;
    const used = mine.find((r) => r.status === "USED");
    return {
      ...toConfig(s),
      id: s.id,
      status: s.status,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
      entries: s.entriesCount,
      won: total - cancelled,
      used: used?._count._all ?? 0,
      blocked: blocked.find((b) => b.surpriseId === s.id)?._count._all ?? 0,
      salesWithBenefit: D2(used?._sum.saleAmount ?? 0),
      discountTotal: D2(used?._sum.discountAmount ?? 0),
      currentBlock:
        s.mode === "EVERY_N" && s.everyN
          ? { block: Math.floor(s.entriesCount / s.everyN) + 1, filled: s.entriesCount % s.everyN, size: s.everyN }
          : null,
    };
  });
}

export async function listSurpriseEntries(
  tenantId: string,
  surpriseId: string,
  page: number
): Promise<{ rows: SurpriseEntryRowDTO[]; total: number; page: number; pageSize: number } | null> {
  const surprise = await prisma.loyaltySurprise.findFirst({ where: { id: surpriseId, tenantId }, select: { id: true } });
  if (!surprise) return null;
  const pageSize = 25;
  const p = Math.max(1, page);
  const [total, entries] = await Promise.all([
    prisma.loyaltySurpriseEntry.count({ where: { surpriseId } }),
    prisma.loyaltySurpriseEntry.findMany({
      where: { surpriseId },
      orderBy: { createdAt: "desc" },
      skip: (p - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  const orderIds = [...new Set(entries.map((e) => e.orderId))];
  const customerIds = [...new Set(entries.map((e) => e.customerId))];
  const rewardIds = entries.map((e) => e.rewardId).filter((x): x is string => !!x);
  const [orders, customers, rewards] = await Promise.all([
    orderIds.length
      ? prisma.order.findMany({ where: { id: { in: orderIds }, tenantId }, select: { id: true, number: true } })
      : [],
    customerIds.length
      ? prisma.customer.findMany({
          where: { id: { in: customerIds }, tenantId },
          select: { id: true, firstName: true, lastName: true, phone: true },
        })
      : [],
    rewardIds.length ? prisma.loyaltyReward.findMany({ where: { id: { in: rewardIds } } }) : [],
  ]);
  const orderNumber = new Map(orders.map((o) => [o.id, o.number]));
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const rewardById = new Map(rewards.map((r) => [r.id, r]));
  const now = new Date();
  return {
    total,
    page: p,
    pageSize,
    rows: entries.map((e) => {
      const c = customerById.get(e.customerId);
      const r = e.rewardId ? rewardById.get(e.rewardId) : undefined;
      return {
        id: e.id,
        orderNumber: orderNumber.get(e.orderId) ?? null,
        customerName: c ? `${c.firstName} ${c.lastName}`.trim() : "—",
        customerPhone: c?.phone ?? "",
        createdAt: e.createdAt.toISOString(),
        block: e.block != null ? e.block + 1 : null,
        position: e.position,
        outcome: e.outcome,
        note: e.note,
        prize: r ? { type: r.rewardType, value: r.rewardValue } : null,
        rewardState: r ? rewardState(r, now) : null,
      };
    }),
  };
}

// --- Lo que ve el cliente ---------------------------------------------------------------------

// Las sorpresas activas del local, para la carta y el checkout. Vacío si el local no las tiene.
export async function publicSurprises(tenantId: string): Promise<PublicSurpriseDTO[]> {
  if (!(await isSurpriseEnabled(tenantId))) return [];
  const now = new Date();
  const surprises = await prisma.loyaltySurprise.findMany({
    where: { tenantId, status: "ACTIVE", OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    orderBy: { createdAt: "asc" },
  });
  return surprises.map((s) => ({
    id: s.id,
    name: s.name,
    mode: s.mode,
    everyN: s.everyN,
    chancePercent: s.chancePercent,
    minPurchase: s.minPurchase,
    orderTypes: s.orderTypes,
    orderDays: s.orderDays,
    prizes: parsePrizes(s.prizes).map((p) => ({ type: p.type, value: p.value })),
    minRedeem: s.minRedeem,
    validDays: s.validDays,
    enabledDays: s.enabledDays,
    terms: s.terms,
    endsAt: s.endsAt?.toISOString() ?? null,
  }));
}

// Lo que se le muestra a un cliente de uno de sus pedidos: en qué sorpresas participa (todavía no
// se sabe) y el resultado de las que ya se sortearon. Del resultado, solo "ganó / no ganó": un
// premio que tocaba pero quedó sin emitir por un tope se cuenta como no ganado.
export async function orderSurpriseView(
  tenantId: string,
  orderId: string
): Promise<{ results: OrderSurpriseDTO[]; pending: OrderSurprisePendingDTO[] }> {
  const empty = { results: [], pending: [] };
  if (!(await isSurpriseEnabled(tenantId))) return empty;
  const order = await prisma.order.findFirst({
    where: { id: orderId, tenantId },
    select: {
      status: true,
      loyaltyAppliedAt: true,
      createdAt: true,
      total: true,
      deliveryFee: true,
      orderType: true,
      customerId: true,
    },
  });
  if (!order || !order.customerId) return empty;

  const entries = await prisma.loyaltySurpriseEntry.findMany({
    where: { orderId, surprise: { tenantId } },
    include: { surprise: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  const rewardIds = entries.map((e) => e.rewardId).filter((x): x is string => !!x);
  const rewards = rewardIds.length ? await prisma.loyaltyReward.findMany({ where: { id: { in: rewardIds } } }) : [];
  const rewardById = new Map(rewards.map((r) => [r.id, r]));

  const results: OrderSurpriseDTO[] = entries.map((e) => {
    const r = e.rewardId ? rewardById.get(e.rewardId) : undefined;
    return {
      surpriseId: e.surpriseId,
      name: e.surprise.name,
      won: e.outcome === "WON" && !!r,
      reward: r
        ? {
            id: r.id,
            rewardType: r.rewardType,
            rewardValue: r.rewardValue,
            minRedeem: r.minRedeem,
            enabledDays: r.enabledDays,
            expiresAt: r.expiresAt.toISOString(),
          }
        : null,
    };
  });

  // Participa pero todavía no se sorteó: el pedido no se entregó (o se está procesando).
  let pending: OrderSurprisePendingDTO[] = [];
  if (order.status !== "CANCELLED" && !order.loyaltyAppliedAt) {
    const active = await prisma.loyaltySurprise.findMany({
      where: { tenantId, status: "ACTIVE", OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
      orderBy: { createdAt: "asc" },
    });
    const amount = D2(Math.max(0, order.total - order.deliveryFee));
    pending = active
      .filter(
        (s) =>
          !entries.some((e) => e.surpriseId === s.id) &&
          isOrderEligible(toEligibility(s), {
            customerId: order.customerId,
            amount,
            orderType: order.orderType,
            createdAt: order.createdAt,
          }).ok
      )
      .map((s) => ({ surpriseId: s.id, name: s.name }));
  }
  return { results, pending };
}
