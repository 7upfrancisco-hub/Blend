import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rewardState } from "@/lib/loyalty";
import type { LoyaltyRewardState } from "@/lib/loyalty-shared";
import type {
  LoyaltyClientRowDTO,
  LoyaltyHistoryItemDTO,
  LoyaltyRewardsPageDTO,
  LoyaltySummaryDTO,
} from "@/lib/loyalty-panel-shared";

// Consultas del panel de Fidelización del local (Fase 35). Solo server.

const D2 = (n: number) => Math.round(n * 100) / 100;

// Pedidos que cuentan para "pedidos" y "gasto" de un cliente: los que el local
// aceptó. Mismo criterio que la lista de clientes y las métricas.
const ACCEPTED_ORDER_STATUSES = ["CONFIRMED", "IN_PROGRESS", "READY", "DELIVERED"] as const;

export async function loyaltySummary(tenantId: string): Promise<LoyaltySummaryDTO> {
  const [customersRow, grouped] = await Promise.all([
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(DISTINCT lp."customerId") AS n
      FROM "LoyaltyProgress" lp
      JOIN "LoyaltyProgram" p ON p."id" = lp."programId"
      WHERE p."tenantId" = ${tenantId}`,
    prisma.loyaltyReward.groupBy({
      by: ["status"],
      where: { customer: { tenantId } },
      _count: { _all: true },
      _sum: { saleAmount: true, discountAmount: true },
    }),
  ]);
  const used = grouped.find((g) => g.status === "USED");
  const cancelled = grouped.find((g) => g.status === "CANCELLED")?._count._all ?? 0;
  const total = grouped.reduce((s, g) => s + g._count._all, 0);
  const issued = total - cancelled;
  const usedCount = used?._count._all ?? 0;
  return {
    customers: Number(customersRow[0]?.n ?? 0),
    issued,
    used: usedCount,
    redemptionRate: issued > 0 ? usedCount / issued : null,
    salesWithBenefit: D2(used?._sum.saleAmount ?? 0),
    discountTotal: D2(used?._sum.discountAmount ?? 0),
  };
}

export async function listLoyaltyClients(
  tenantId: string,
  search: string
): Promise<LoyaltyClientRowDTO[]> {
  const q = search.trim();
  const digits = q.replace(/\D/g, "");
  const customers = await prisma.customer.findMany({
    where: {
      tenantId,
      OR: [{ loyaltyProgress: { some: {} } }, { loyaltyRewards: { some: {} } }],
      ...(q
        ? {
            AND: [
              {
                OR: [
                  { firstName: { contains: q, mode: "insensitive" as const } },
                  { lastName: { contains: q, mode: "insensitive" as const } },
                  ...(digits ? [{ phone: { contains: digits } }] : []),
                ],
              },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      loyaltyProgress: {
        select: {
          value: true,
          completed: true,
          program: { select: { name: true, type: true, goal: true, status: true } },
        },
      },
      loyaltyRewards: {
        where: { status: "AVAILABLE", expiresAt: { gt: new Date() } },
        select: { id: true },
      },
    },
  });
  if (customers.length === 0) return [];

  const stats = await prisma.order.groupBy({
    by: ["customerId"],
    where: {
      tenantId,
      customerId: { in: customers.map((c) => c.id) },
      status: { in: [...ACCEPTED_ORDER_STATUSES] },
    },
    _count: { _all: true },
    _sum: { total: true },
    _min: { createdAt: true },
    _max: { createdAt: true },
  });
  const byCustomer = new Map(stats.map((s) => [s.customerId, s]));

  return customers.map((c) => {
    const st = byCustomer.get(c.id);
    const orders = st?._count._all ?? 0;
    const spent = D2(st?._sum.total ?? 0);
    return {
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      phone: c.phone,
      orders,
      spent,
      avgTicket: orders > 0 ? D2(spent / orders) : 0,
      firstOrderAt: st?._min.createdAt?.toISOString() ?? null,
      lastOrderAt: st?._max.createdAt?.toISOString() ?? null,
      availableRewards: c.loyaltyRewards.length,
      progress: c.loyaltyProgress
        .filter((p) => p.program.status !== "FINISHED")
        .map((p) => ({
          programName: p.program.name,
          type: p.program.type,
          goal: p.program.goal,
          value: p.value,
          completed: p.completed,
        })),
    };
  });
}

export type RewardStateFilter = "ALL" | LoyaltyRewardState;

export async function listLoyaltyRewards(
  tenantId: string,
  opts: { state: RewardStateFilter; search: string; page: number }
): Promise<LoyaltyRewardsPageDTO> {
  const pageSize = 25;
  const now = new Date();
  const q = opts.search.trim();
  const digits = q.replace(/\D/g, "");

  // "Vencido" no se guarda: es un beneficio disponible cuya fecha ya pasó.
  const stateWhere: Prisma.LoyaltyRewardWhereInput =
    opts.state === "AVAILABLE"
      ? { status: "AVAILABLE", expiresAt: { gt: now } }
      : opts.state === "EXPIRED"
        ? { status: "AVAILABLE", expiresAt: { lte: now } }
        : opts.state === "USED" || opts.state === "CANCELLED"
          ? { status: opts.state }
          : {};

  const where: Prisma.LoyaltyRewardWhereInput = {
    customer: {
      tenantId,
      ...(q
        ? {
            OR: [
              { firstName: { contains: q, mode: "insensitive" as const } },
              { lastName: { contains: q, mode: "insensitive" as const } },
              ...(digits ? [{ phone: { contains: digits } }] : []),
            ],
          }
        : {}),
    },
    ...stateWhere,
  };

  const page = Math.max(1, opts.page);
  const [total, rows] = await Promise.all([
    prisma.loyaltyReward.count({ where }),
    prisma.loyaltyReward.findMany({
      where,
      orderBy: { issuedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        customer: { select: { firstName: true, lastName: true, phone: true } },
        usedOrder: { select: { number: true } },
      },
    }),
  ]);
  return {
    total,
    page,
    pageSize,
    rows: rows.map((r) => ({
      id: r.id,
      customerId: r.customerId,
      customerName: `${r.customer.firstName} ${r.customer.lastName}`.trim(),
      customerPhone: r.customer.phone,
      programName: r.programName,
      isSurprise: r.surpriseId != null,
      rewardType: r.rewardType,
      rewardValue: r.rewardValue,
      issuedAt: r.issuedAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      state: rewardState(r, now),
      usedAt: r.usedAt?.toISOString() ?? null,
      usedOrderNumber: r.usedOrder?.number ?? null,
      discountAmount: r.discountAmount,
      saleAmount: r.saleAmount,
    })),
  };
}

// Últimos movimientos de un cliente, con el número de pedido que los generó.
export async function customerLoyaltyHistory(
  tenantId: string,
  customerId: string
): Promise<LoyaltyHistoryItemDTO[]> {
  const txs = await prisma.loyaltyTransaction.findMany({
    where: { tenantId, customerId },
    orderBy: { createdAt: "desc" },
    take: 40,
  });
  if (txs.length === 0) return [];
  const orderIds = [...new Set(txs.map((t) => t.orderId).filter((x): x is string => !!x))];
  const programIds = [...new Set(txs.map((t) => t.programId).filter((x): x is string => !!x))];
  const [orders, programs] = await Promise.all([
    orderIds.length
      ? prisma.order.findMany({ where: { id: { in: orderIds }, tenantId }, select: { id: true, number: true } })
      : [],
    programIds.length
      ? prisma.loyaltyProgram.findMany({ where: { id: { in: programIds }, tenantId }, select: { id: true, name: true } })
      : [],
  ]);
  const orderNumber = new Map(orders.map((o) => [o.id, o.number]));
  const programName = new Map(programs.map((p) => [p.id, p.name]));
  return txs.map((t) => ({
    id: t.id,
    type: t.type,
    amount: t.amount,
    note: t.note,
    programName: t.programId ? (programName.get(t.programId) ?? null) : null,
    orderNumber: t.orderId ? (orderNumber.get(t.orderId) ?? null) : null,
    createdAt: t.createdAt.toISOString(),
  }));
}
