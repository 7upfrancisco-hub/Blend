import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { LoyaltyProgram, LoyaltyReward } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import { normalizeArPhone } from "@/lib/phone";
import { coinsText } from "@/lib/coins";
import {
  cancelOrderSurpriseRewards,
  drawOrderSurprises,
  findOrderSurpriseRewards,
  surpriseActiveFrom,
} from "@/lib/loyalty-surprise";
import {
  clearLimit,
  isBlocked,
  recordFailure,
  rlKey,
  tooManyRequests,
} from "@/lib/rate-limit";
import type {
  CustomerLoyaltyDTO,
  LoyaltyProgramDTO,
  LoyaltyRewardDTO,
  LoyaltyRewardState,
} from "@/lib/loyalty-shared";

// Fidelización de clientes (Fase 35, integración paga "loyalty"). Solo server.
//
// Reglas:
//  - Un pedido suma progreso UNA sola vez, al pasar a Entregado. Lo garantiza una
//    marca atómica en el pedido (loyaltyAppliedAt), igual que el stock.
//  - Un error de fidelización NUNCA frena una entrega: se procesa aparte, después
//    de responder; si falla queda pendiente y se reintenta en la próxima entrega.
//  - Cuenta el pedido por lo que se pagó en productos (total menos envío, con los
//    descuentos ya aplicados) y solo si es de al menos la compra mínima del programa.
//  - Solo suman los pedidos entregados mientras la integración está activa, el
//    programa está activo y después de que el programa se creó (no es retroactivo).
//  - Al llegar a la meta se emite un beneficio con vencimiento; si el programa es
//    repetible el sobrante pasa al ciclo siguiente.
//  - Los beneficios guardan un snapshot del programa: editarlo no cambia los ya emitidos.
//  - Todo movimiento queda en LoyaltyTransaction (nunca se edita ni se borra).
//  - Si el local tiene Sorpresas, el mismo pedido entregado participa también de los sorteos
//    (ver src/lib/loyalty-surprise.ts), dentro de la misma transacción y con la misma marca.

const D2 = (n: number) => Math.round(n * 100) / 100;
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Tope de beneficios que un solo pedido puede desbloquear (un pedido enorme en un
// programa por monto podría cruzar la meta varias veces).
const MAX_REWARDS_PER_ORDER = 10;
// Hasta cuándo se reintenta un pedido entregado que quedó sin procesar.
const RETRY_WINDOW_MS = 3 * DAY_MS;

export const LOYALTY_KEY = "loyalty" as const;

export const IDENTITY_MISMATCH_MESSAGE =
  "No encontramos ese teléfono con ese email. Usá los mismos datos con los que hiciste tu pedido.";

type Tx = Prisma.TransactionClient;

export async function isLoyaltyEnabled(tenantId: string): Promise<boolean> {
  return isIntegrationActive(tenantId, LOYALTY_KEY);
}

// Para las rutas del panel: 409 si el local no tiene la integración activa.
export async function loyaltyGate(tenantId: string): Promise<NextResponse | null> {
  if (await isLoyaltyEnabled(tenantId)) return null;
  return NextResponse.json(
    { error: "La integración de Fidelización no está activa en este local." },
    { status: 409 }
  );
}

// --- Identificación del cliente: teléfono + email de sus pedidos -------------------

// Minúsculas y sin espacios: "Ana@Gmail.com " y "ana@gmail.com" son el mismo email.
export function normalizeEmail(raw: string): string {
  return (raw ?? "").trim().toLowerCase();
}

// Cliente que se identifica con el teléfono y el email de sus pedidos. null si no
// coinciden (no se distingue "no existe" de "otro email"). Un cliente sin email
// guardado no puede identificarse: lo carga en su próximo pedido.
export async function findCustomerByPhoneAndEmail(
  tenantId: string,
  rawPhone: string,
  rawEmail: string
): Promise<{ id: string; firstName: string } | null> {
  const phone = normalizeArPhone(rawPhone);
  const email = normalizeEmail(rawEmail);
  if (!phone || !email) return null;
  const customer = await prisma.customer.findUnique({
    where: { tenantId_phone: { tenantId, phone } },
    select: { id: true, firstName: true, email: true },
  });
  if (!customer?.email) return null;
  const a = Buffer.from(normalizeEmail(customer.email));
  const b = Buffer.from(email);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { id: customer.id, firstName: customer.firstName };
}

// --- Programas ----------------------------------------------------------------

const money = z.number().finite().min(0).max(100_000_000);

export const programInputSchema = z
  .object({
    name: z.string().trim().min(1, "Poné un nombre al programa.").max(60, "El nombre es muy largo."),
    type: z.enum(["PURCHASES", "AMOUNT"]),
    goal: z.number().finite().positive("La meta tiene que ser mayor a 0.").max(100_000_000),
    minPurchase: money,
    rewardType: z.enum(["FIXED", "PERCENT"]),
    rewardValue: z.number().finite().positive("El valor de la recompensa tiene que ser mayor a 0.").max(100_000_000),
    minRedeem: money,
    validDays: z.number().int("La vigencia son días enteros.").min(1, "La vigencia es de al menos 1 día.").max(365, "La vigencia máxima es 365 días."),
    enabledDays: z.array(z.number().int().min(0).max(6)).max(7),
    repeatable: z.boolean(),
  })
  .superRefine((p, ctx) => {
    if (p.type === "PURCHASES" && (!Number.isInteger(p.goal) || p.goal > 1000)) {
      ctx.addIssue({ code: "custom", path: ["goal"], message: "La meta es una cantidad entera de compras (hasta 1.000)." });
    }
    if (p.rewardType === "PERCENT" && p.rewardValue > 100) {
      ctx.addIssue({ code: "custom", path: ["rewardValue"], message: "El porcentaje no puede pasar de 100." });
    }
  });

export type ProgramInput = z.infer<typeof programInputSchema>;

// Lunes a domingo todos marcados = todos los días: se guarda como lista vacía.
function normalizeDays(days: number[]): number[] {
  const set = [...new Set(days)].sort((a, b) => a - b);
  return set.length === 7 ? [] : set;
}

export async function listPrograms(tenantId: string): Promise<LoyaltyProgramDTO[]> {
  const programs = await prisma.loyaltyProgram.findMany({
    where: { tenantId },
    orderBy: { createdAt: "asc" },
  });
  if (programs.length === 0) return [];
  const ids = programs.map((p) => p.id);
  const [progress, rewards] = await Promise.all([
    prisma.loyaltyProgress.groupBy({ by: ["programId"], where: { programId: { in: ids } }, _count: { _all: true } }),
    prisma.loyaltyReward.groupBy({
      by: ["programId", "status"],
      where: { programId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  return programs.map((p) => {
    const mine = rewards.filter((r) => r.programId === p.id);
    const count = (s?: string) =>
      mine.filter((r) => (s ? r.status === s : true)).reduce((sum, r) => sum + r._count._all, 0);
    return {
      id: p.id,
      name: p.name,
      type: p.type,
      goal: p.goal,
      minPurchase: p.minPurchase,
      rewardType: p.rewardType,
      rewardValue: p.rewardValue,
      minRedeem: p.minRedeem,
      validDays: p.validDays,
      enabledDays: p.enabledDays,
      repeatable: p.repeatable,
      status: p.status,
      startsAt: p.startsAt.toISOString(),
      createdAt: p.createdAt.toISOString(),
      customers: progress.find((x) => x.programId === p.id)?._count._all ?? 0,
      // Emitidos = todos menos los anulados; usados = los canjeados.
      issued: count() - count("CANCELLED"),
      used: count("USED"),
    };
  });
}

export async function createProgram(tenantId: string, input: ProgramInput): Promise<LoyaltyProgram> {
  return prisma.loyaltyProgram.create({
    data: { ...input, enabledDays: normalizeDays(input.enabledDays), tenantId },
  });
}

export type ProgramResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

// Edita un programa. El tipo (compras / monto) no se cambia una vez creado: el
// avance de los clientes dejaría de tener sentido. Los beneficios ya emitidos no
// cambian (tienen su propio snapshot).
export async function updateProgram(
  tenantId: string,
  id: string,
  input: ProgramInput
): Promise<ProgramResult<LoyaltyProgram>> {
  const existing = await prisma.loyaltyProgram.findFirst({ where: { id, tenantId } });
  if (!existing) return fail(404, "El programa no existe.");
  if (existing.status === "FINISHED") return fail(409, "El programa está finalizado y no se puede editar.");
  if (input.type !== existing.type) {
    return fail(409, "No se puede cambiar el tipo de un programa. Creá uno nuevo.");
  }
  const updated = await prisma.loyaltyProgram.update({
    where: { id },
    data: { ...input, enabledDays: normalizeDays(input.enabledDays) },
  });
  return { ok: true, data: updated };
}

export type ProgramAction = "pause" | "resume" | "finish";

export async function changeProgramStatus(
  tenantId: string,
  id: string,
  action: ProgramAction
): Promise<ProgramResult> {
  const existing = await prisma.loyaltyProgram.findFirst({ where: { id, tenantId } });
  if (!existing) return fail(404, "El programa no existe.");
  if (existing.status === "FINISHED") return fail(409, "El programa ya está finalizado.");
  const next = action === "pause" ? "PAUSED" : action === "resume" ? "ACTIVE" : "FINISHED";
  if (existing.status === next) return { ok: true, data: undefined };
  await prisma.loyaltyProgram.update({ where: { id }, data: { status: next } });
  return { ok: true, data: undefined };
}

// Solo se borra un programa sin actividad; si ya tuvo avances o beneficios se
// finaliza (el historial no se pierde).
export async function deleteProgram(tenantId: string, id: string): Promise<ProgramResult> {
  const existing = await prisma.loyaltyProgram.findFirst({ where: { id, tenantId } });
  if (!existing) return fail(404, "El programa no existe.");
  const [progress, rewards] = await Promise.all([
    prisma.loyaltyProgress.count({ where: { programId: id } }),
    prisma.loyaltyReward.count({ where: { programId: id } }),
  ]);
  if (progress > 0 || rewards > 0) {
    return fail(409, "Este programa ya tiene actividad: no se puede borrar, pero podés finalizarlo.");
  }
  await prisma.loyaltyProgram.delete({ where: { id } });
  return { ok: true, data: undefined };
}

// --- Progreso al entregar un pedido -------------------------------------------

export type LoyaltyApplyResult = "applied" | "already" | "skipped";

// Fila del progreso bloqueada hasta el fin de la transacción: dos pedidos del mismo
// cliente que se entregan a la vez no pueden duplicar progreso ni beneficios.
async function lockedProgress(tx: Tx, programId: string, customerId: string) {
  // La fila se crea con INSERT ... ON CONFLICT DO NOTHING (skipDuplicates): dos
  // pedidos simultáneos de un cliente nuevo no chocan, el segundo espera al primero.
  // (upsert no sirve acá: no es atómico y uno de los dos fallaría por duplicado.)
  await tx.loyaltyProgress.createMany({ data: [{ programId, customerId }], skipDuplicates: true });
  const [locked] = await tx.$queryRaw<{ id: string; value: number; cycle: number; completed: boolean }[]>`
    SELECT "id", "value", "cycle", "completed" FROM "LoyaltyProgress"
    WHERE "programId" = ${programId} AND "customerId" = ${customerId} FOR UPDATE`;
  return locked;
}

function newReward(
  tenantId: string,
  program: LoyaltyProgram,
  customerId: string,
  orderId: string,
  now: Date
): Prisma.LoyaltyRewardUncheckedCreateInput {
  return {
    programId: program.id,
    customerId,
    programName: program.name,
    rewardType: program.rewardType,
    rewardValue: program.rewardValue,
    minRedeem: program.minRedeem,
    enabledDays: program.enabledDays,
    issuedAt: now,
    expiresAt: new Date(now.getTime() + program.validDays * DAY_MS),
    earnedOrderId: orderId,
  };
}

// Suma el pedido entregado al progreso del cliente en cada programa activo y emite
// los beneficios que correspondan. Idempotente: si ya se procesó no hace nada.
export async function applyOrderLoyalty(orderId: string, tenantId: string): Promise<LoyaltyApplyResult> {
  const integration = await prisma.tenantIntegration.findUnique({
    where: { tenantId_integrationKey: { tenantId, integrationKey: LOYALTY_KEY } },
    select: { status: true, activeFrom: true },
  });
  if (integration?.status !== "ACTIVE" || !integration.activeFrom) return "skipped";
  // Sorpresas: desde cuándo está activa su integración (null = el local no las tiene).
  const surpriseFrom = await surpriseActiveFrom(tenantId);

  return prisma.$transaction(async (tx) => {
    // Marca atómica: de varios procesos simultáneos, solo uno la consigue. Solo
    // cuentan los pedidos entregados mientras la integración estuvo activa.
    const marked = await tx.order.updateMany({
      where: {
        id: orderId,
        tenantId,
        status: "DELIVERED",
        loyaltyAppliedAt: null,
        deliveredAt: { gte: integration.activeFrom! },
      },
      data: { loyaltyAppliedAt: new Date() },
    });
    if (marked.count === 0) return "already";

    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        customerId: true,
        total: true,
        deliveryFee: true,
        deliveredAt: true,
        orderType: true,
        createdAt: true,
      },
    });
    // Pedido sin cliente identificable (teléfono no válido): no hay a quién sumarle.
    if (!order.customerId || !order.deliveredAt) return "applied";

    const amount = D2(Math.max(0, order.total - order.deliveryFee));
    if (amount <= 0) return "applied";

    const programs = await tx.loyaltyProgram.findMany({
      where: { tenantId, status: "ACTIVE", startsAt: { lte: order.deliveredAt } },
      orderBy: { createdAt: "asc" },
    });
    const now = new Date();

    for (const program of programs) {
      if (amount < program.minPurchase) continue;

      const progress = await lockedProgress(tx, program.id, order.customerId);
      if (progress.completed) continue;

      const delta = program.type === "PURCHASES" ? 1 : amount;
      let value = D2(progress.value + delta);
      let cycle = progress.cycle;
      let completed = false;
      let issued = 0;

      while (value >= program.goal - 1e-9 && issued < MAX_REWARDS_PER_ORDER) {
        const reward = await tx.loyaltyReward.create({
          data: newReward(tenantId, program, order.customerId, orderId, now),
          select: { id: true },
        });
        await tx.loyaltyTransaction.create({
          data: {
            tenantId,
            customerId: order.customerId,
            programId: program.id,
            rewardId: reward.id,
            orderId,
            type: "ISSUE",
            amount: program.rewardValue,
            note: `Ciclo ${cycle} completo`,
          },
        });
        issued++;
        value = D2(value - program.goal);
        cycle++;
        if (!program.repeatable) {
          completed = true;
          value = 0;
          break;
        }
      }

      await tx.loyaltyProgress.update({
        where: { id: progress.id },
        data: { value, cycle, completed },
      });
      await tx.loyaltyTransaction.create({
        data: {
          tenantId,
          customerId: order.customerId,
          programId: program.id,
          orderId,
          type: "EARN",
          amount: delta,
        },
      });
    }

    // Sorpresas: el pedido entregado participa de los sorteos de las que estén activas.
    if (surpriseFrom) {
      await drawOrderSurprises(
        tx,
        {
          tenantId,
          orderId,
          customerId: order.customerId,
          amount,
          orderType: order.orderType,
          createdAt: order.createdAt,
          deliveredAt: order.deliveredAt,
        },
        surpriseFrom
      );
    }
    return "applied";
  }, TX_OPTIONS);
}

// Pedidos entregados que quedaron sin procesar por un error: se reintentan de a
// pocos y solo los recientes y posteriores a la activación de la integración.
export async function applyPendingLoyalty(tenantId: string, limit = 5): Promise<number> {
  const integration = await prisma.tenantIntegration.findUnique({
    where: { tenantId_integrationKey: { tenantId, integrationKey: LOYALTY_KEY } },
    select: { status: true, activeFrom: true },
  });
  if (integration?.status !== "ACTIVE" || !integration.activeFrom) return 0;

  const since = new Date(Math.max(integration.activeFrom.getTime(), Date.now() - RETRY_WINDOW_MS));
  const pending = await prisma.order.findMany({
    where: {
      tenantId,
      status: "DELIVERED",
      loyaltyAppliedAt: null,
      customerId: { not: null },
      deliveredAt: { gte: since },
    },
    orderBy: { deliveredAt: "asc" },
    take: limit,
    select: { id: true },
  });
  let done = 0;
  for (const o of pending) {
    try {
      if ((await applyOrderLoyalty(o.id, tenantId)) === "applied") done++;
    } catch (err) {
      console.error("Fidelización: reintento falló para el pedido", o.id, err);
    }
  }
  return done;
}

// Lo que se llama al marcar un pedido como Entregado. Nunca lanza: cualquier
// problema queda en el log y el pedido queda pendiente para el reintento.
export async function applyLoyaltyAfterDelivery(orderId: string, tenantId: string): Promise<void> {
  try {
    if (!(await isLoyaltyEnabled(tenantId))) return;
    await applyOrderLoyalty(orderId, tenantId);
    await applyPendingLoyalty(tenantId);
  } catch (err) {
    console.error("Fidelización: no se pudo procesar el pedido", orderId, err);
  }
}

// --- Anular el progreso de un pedido entregado ---------------------------------

export type ReverseErrorCode = "NOT_FOUND" | "NOT_APPLIED" | "ALREADY_REVERSED";

export class LoyaltyReverseError extends Error {
  constructor(public code: ReverseErrorCode) {
    super(code);
  }
}

// Un pedido entregado no se cancela, así que esta es la forma de deshacer lo que
// sumó (por ejemplo ante una devolución): resta el avance y anula los beneficios
// que ese pedido desbloqueó y todavía no se usaron. Si alguno ya se usó, queda
// como está y el avance no se toca (el cliente ya lo aprovechó). No cambia el
// estado del pedido ni la facturación. Se hace una sola vez por pedido.
export async function reverseOrderLoyalty(
  orderId: string,
  tenantId: string,
  reason: string,
  userName: string | null
): Promise<{ programs: number; rewardsCancelled: number; rewardsKept: number }> {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, tenantId },
      select: { loyaltyAppliedAt: true, loyaltyReversedAt: true },
    });
    if (!order) throw new LoyaltyReverseError("NOT_FOUND");
    if (!order.loyaltyAppliedAt) throw new LoyaltyReverseError("NOT_APPLIED");

    const earns = await tx.loyaltyTransaction.findMany({
      where: { tenantId, orderId, type: "EARN" },
      orderBy: { programId: "asc" },
    });
    const surpriseRewards = await findOrderSurpriseRewards(tx, tenantId, orderId);
    if (earns.length === 0 && surpriseRewards.length === 0) throw new LoyaltyReverseError("NOT_APPLIED");

    const marked = await tx.order.updateMany({
      where: { id: orderId, tenantId, loyaltyAppliedAt: { not: null }, loyaltyReversedAt: null },
      data: { loyaltyReversedAt: new Date() },
    });
    if (marked.count === 0) throw new LoyaltyReverseError("ALREADY_REVERSED");

    const note = userName ? `${reason} (${userName})` : reason;
    const now = new Date();
    let rewardsCancelled = 0;
    let rewardsKept = 0;

    for (const earn of earns) {
      if (!earn.programId) continue;
      const program = await tx.loyaltyProgram.findUnique({ where: { id: earn.programId } });
      if (!program) continue;

      const progress = await lockedProgress(tx, program.id, earn.customerId);
      const issued = await tx.loyaltyReward.findMany({
        where: { earnedOrderId: orderId, programId: program.id },
      });
      const used = issued.filter((r) => r.status === "USED");
      const available = issued.filter((r) => r.status === "AVAILABLE");

      for (const r of available) {
        await tx.loyaltyReward.update({
          where: { id: r.id },
          data: { status: "CANCELLED", cancelledAt: now, cancelReason: `Pedido anulado: ${reason}` },
        });
        await tx.loyaltyTransaction.create({
          data: {
            tenantId,
            customerId: earn.customerId,
            programId: program.id,
            rewardId: r.id,
            orderId,
            type: "CANCEL",
            amount: r.rewardValue,
            note,
          },
        });
        rewardsCancelled++;
      }
      rewardsKept += used.length;

      // Si algún beneficio de este pedido ya se usó, el avance queda como está.
      if (used.length === 0) {
        const n = issued.length;
        const value = Math.max(0, D2(progress.value + program.goal * n - earn.amount));
        await tx.loyaltyProgress.update({
          where: { id: progress.id },
          data: {
            value,
            cycle: Math.max(1, progress.cycle - n),
            ...(n > 0 ? { completed: false } : {}),
          },
        });
      }
      await tx.loyaltyTransaction.create({
        data: {
          tenantId,
          customerId: earn.customerId,
          programId: program.id,
          orderId,
          type: "REVERSAL",
          amount: earn.amount,
          note: used.length > 0 ? `${note} · un beneficio ya usado: el avance no se modificó` : note,
        },
      });
    }

    // Premios de Sorpresa que desbloqueó el pedido: los que no se usaron se anulan. El pedido
    // sigue contando en su bloque (no se vuelve a sortear).
    if (surpriseRewards.length > 0) {
      const done = await cancelOrderSurpriseRewards(tx, { tenantId, orderId, note, rewards: surpriseRewards });
      rewardsCancelled += done.cancelled;
      rewardsKept += done.kept;
    }
    return { programs: earns.length, rewardsCancelled, rewardsKept };
  }, TX_OPTIONS);
}

// --- Usar un beneficio en un pedido -------------------------------------------

export function rewardState(
  r: Pick<LoyaltyReward, "status" | "expiresAt">,
  now = new Date()
): LoyaltyRewardState {
  if (r.status === "AVAILABLE" && r.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return r.status;
}

// Día de la semana en horario de Argentina (0 = domingo).
export function argentinaWeekday(now: Date): number {
  return new Date(now.getTime() - AR_OFFSET_MS).getUTCDay();
}

export type RewardPricingResult =
  | { ok: true; reward: LoyaltyReward; discountAmount: number }
  | { ok: false; status: number; error: string };

// Valida que el beneficio se pueda usar ahora en este pedido y calcula cuánto
// descuenta. `itemsSubtotal` sale SIEMPRE del servidor (productos con los
// descuentos automáticos ya aplicados), nunca de lo que mande el cliente. No
// descuenta más que los productos ni toca el envío.
export async function priceReward(
  tenantId: string,
  customerId: string,
  rewardId: string,
  itemsSubtotal: number,
  now = new Date()
): Promise<RewardPricingResult> {
  if (!(await isLoyaltyEnabled(tenantId))) {
    return { ok: false, status: 409, error: "Los beneficios no están disponibles en este momento." };
  }
  // Mismo mensaje para "no existe" y "no es tuyo": no se revela nada ajeno.
  const reward = await prisma.loyaltyReward.findFirst({
    where: { id: rewardId, customerId, customer: { tenantId } },
  });
  if (!reward) return { ok: false, status: 404, error: "Ese beneficio no existe." };

  const state = rewardState(reward, now);
  if (state === "USED") return { ok: false, status: 409, error: "Ese beneficio ya se usó." };
  if (state === "EXPIRED") return { ok: false, status: 409, error: "Ese beneficio venció." };
  if (state === "CANCELLED") return { ok: false, status: 409, error: "Ese beneficio fue anulado." };

  if (reward.enabledDays.length > 0 && !reward.enabledDays.includes(argentinaWeekday(now))) {
    return { ok: false, status: 409, error: "Ese beneficio no se puede usar hoy." };
  }
  if (itemsSubtotal < reward.minRedeem) {
    return {
      ok: false,
      status: 409,
      error: `Ese beneficio se usa en pedidos de al menos ${coinsText(reward.minRedeem)}.`,
    };
  }

  const raw = reward.rewardType === "PERCENT" ? itemsSubtotal * (reward.rewardValue / 100) : reward.rewardValue;
  const discountAmount = D2(Math.min(raw, itemsSubtotal));
  if (discountAmount <= 0) return { ok: false, status: 409, error: "El beneficio no aplica a este pedido." };
  return { ok: true, reward, discountAmount };
}

export class RewardUnavailableError extends Error {
  constructor() {
    super("REWARD_UNAVAILABLE");
  }
}

// Marca el beneficio como usado por el pedido, dentro de la transacción que crea
// el pedido. Atómico: de dos pedidos simultáneos con el mismo beneficio, solo uno
// lo consigue (el otro recibe RewardUnavailableError y no se crea).
export async function consumeReward(
  tx: Tx,
  opts: {
    tenantId: string;
    rewardId: string;
    customerId: string;
    orderId: string;
    discountAmount: number;
    saleAmount: number;
  }
): Promise<void> {
  const now = new Date();
  const res = await tx.loyaltyReward.updateMany({
    where: {
      id: opts.rewardId,
      customerId: opts.customerId,
      status: "AVAILABLE",
      usedOrderId: null,
      expiresAt: { gt: now },
    },
    data: {
      status: "USED",
      usedOrderId: opts.orderId,
      usedAt: now,
      discountAmount: opts.discountAmount,
      saleAmount: opts.saleAmount,
    },
  });
  if (res.count === 0) throw new RewardUnavailableError();
  const reward = await tx.loyaltyReward.findUniqueOrThrow({
    where: { id: opts.rewardId },
    select: { programId: true },
  });
  await tx.loyaltyTransaction.create({
    data: {
      tenantId: opts.tenantId,
      customerId: opts.customerId,
      programId: reward.programId,
      rewardId: opts.rewardId,
      orderId: opts.orderId,
      type: "REDEEM",
      amount: opts.discountAmount,
    },
  });
}

// Un pedido cancelado antes de entregarse no consumió el beneficio: se libera para
// que el cliente pueda volver a usarlo (si todavía no venció). Mismo criterio que
// el cupón.
export async function releaseOrderReward(tx: Tx, orderId: string, tenantId: string): Promise<boolean> {
  const reward = await tx.loyaltyReward.findUnique({
    where: { usedOrderId: orderId },
    select: { id: true, customerId: true, programId: true, discountAmount: true },
  });
  if (!reward) return false;
  await tx.loyaltyReward.update({
    where: { id: reward.id },
    data: { status: "AVAILABLE", usedOrderId: null, usedAt: null, discountAmount: null, saleAmount: null },
  });
  await tx.loyaltyTransaction.create({
    data: {
      tenantId,
      customerId: reward.customerId,
      programId: reward.programId,
      rewardId: reward.id,
      orderId,
      type: "RELEASE",
      amount: reward.discountAmount ?? 0,
      note: "Pedido cancelado",
    },
  });
  return true;
}

// El local anula un beneficio a mano (por ejemplo uno emitido por error). Solo
// los disponibles; uno ya usado no se toca.
export async function cancelReward(
  tenantId: string,
  rewardId: string,
  reason: string,
  userName: string | null
): Promise<ProgramResult> {
  const reward = await prisma.loyaltyReward.findFirst({
    where: { id: rewardId, customer: { tenantId } },
  });
  if (!reward) return fail(404, "El beneficio no existe.");
  if (reward.status === "USED") return fail(409, "Ese beneficio ya se usó.");
  if (reward.status === "CANCELLED") return fail(409, "Ese beneficio ya está anulado.");
  await prisma.$transaction(async (tx) => {
    const res = await tx.loyaltyReward.updateMany({
      where: { id: rewardId, status: "AVAILABLE" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason },
    });
    if (res.count === 0) throw new RewardUnavailableError();
    await tx.loyaltyTransaction.create({
      data: {
        tenantId,
        customerId: reward.customerId,
        programId: reward.programId,
        rewardId,
        type: "CANCEL",
        amount: reward.rewardValue,
        note: userName ? `${reason} (${userName})` : reason,
      },
    });
  });
  return { ok: true, data: undefined };
}

// --- Lectura de un cliente ------------------------------------------------------

export function toRewardDTO(r: LoyaltyReward, now = new Date()): LoyaltyRewardDTO {
  return {
    id: r.id,
    programId: r.programId,
    surpriseId: r.surpriseId,
    programName: r.programName,
    rewardType: r.rewardType,
    rewardValue: r.rewardValue,
    minRedeem: r.minRedeem,
    enabledDays: r.enabledDays,
    issuedAt: r.issuedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    state: rewardState(r, now),
    usedAt: r.usedAt?.toISOString() ?? null,
    discountAmount: r.discountAmount,
    cancelReason: r.cancelReason,
  };
}

// Avance y beneficios de un cliente, con el email con el que se identifica.
export async function getCustomerLoyalty(
  tenantId: string,
  customerId: string
): Promise<CustomerLoyaltyDTO> {
  const [customer, progress, rewards] = await Promise.all([
    prisma.customer.findFirst({ where: { id: customerId, tenantId }, select: { email: true } }),
    prisma.loyaltyProgress.findMany({
      where: { customerId, program: { tenantId } },
      include: { program: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.loyaltyReward.findMany({
      where: { customerId, customer: { tenantId } },
      orderBy: { issuedAt: "desc" },
      take: 100,
    }),
  ]);
  const now = new Date();
  return {
    email: customer?.email ?? null,
    progress: progress.map((p) => ({
      programId: p.programId,
      programName: p.program.name,
      type: p.program.type,
      goal: p.program.goal,
      value: p.value,
      cycle: p.cycle,
      completed: p.completed,
      rewardType: p.program.rewardType,
      rewardValue: p.program.rewardValue,
      minRedeem: p.program.minRedeem,
      status: p.program.status,
    })),
    rewards: rewards.map((r) => toRewardDTO(r, now)),
  };
}

// --- Lo que ve el cliente en la carta ---------------------------------------------

export interface PublicLoyaltyProgramDTO {
  id: string;
  name: string;
  type: "PURCHASES" | "AMOUNT";
  goal: number;
  minPurchase: number;
  rewardType: "FIXED" | "PERCENT";
  rewardValue: number;
  minRedeem: number;
  validDays: number;
  enabledDays: number[];
  repeatable: boolean;
}

// Los programas activos del local, para mostrarlos en la carta y en el checkout.
// null si el local no tiene la integración o no tiene ningún programa activo.
export async function publicLoyaltyPrograms(tenantId: string): Promise<PublicLoyaltyProgramDTO[] | null> {
  if (!(await isLoyaltyEnabled(tenantId))) return null;
  const programs = await prisma.loyaltyProgram.findMany({
    where: { tenantId, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
  });
  if (programs.length === 0) return null;
  return programs.map((p) => ({
    id: p.id,
    name: p.name,
    type: p.type,
    goal: p.goal,
    minPurchase: p.minPurchase,
    rewardType: p.rewardType,
    rewardValue: p.rewardValue,
    minRedeem: p.minRedeem,
    validDays: p.validDays,
    enabledDays: p.enabledDays,
    repeatable: p.repeatable,
  }));
}

// --- Freno a los intentos de adivinar un email -----------------------------------
//
// Solo cuentan los intentos que FALLAN (un cliente que acierta no se bloquea). Hay
// un contador por teléfono (que es lo que se ataca) y otro más amplio por IP.

const ATTEMPT_WINDOW_S = 15 * 60;
const MAX_FAILS_PER_PHONE = 6;
const MAX_FAILS_PER_IP = 30;

function attemptKeys(tenantId: string, rawPhone: string, ip: string) {
  const phone = normalizeArPhone(rawPhone) ?? rawPhone.replace(/\D/g, "");
  return {
    phone: rlKey("loyalty-phone", tenantId, phone),
    ip: rlKey("loyalty-ip", tenantId, ip),
  };
}

// null = puede intentar; si no, la respuesta 429 lista para devolver.
export async function loyaltyAttemptsBlocked(
  tenantId: string,
  rawPhone: string,
  ip: string
): Promise<NextResponse | null> {
  const keys = attemptKeys(tenantId, rawPhone, ip);
  const [byPhone, byIp] = await Promise.all([
    isBlocked(keys.phone, MAX_FAILS_PER_PHONE),
    isBlocked(keys.ip, MAX_FAILS_PER_IP),
  ]);
  if (byPhone.ok && byIp.ok) return null;
  return tooManyRequests(
    "Probaste muchas veces con datos incorrectos.",
    Math.max(byPhone.retryAfterSeconds, byIp.retryAfterSeconds)
  );
}

export async function recordLoyaltyFailure(tenantId: string, rawPhone: string, ip: string): Promise<void> {
  const keys = attemptKeys(tenantId, rawPhone, ip);
  await Promise.all([
    recordFailure(keys.phone, ATTEMPT_WINDOW_S),
    recordFailure(keys.ip, ATTEMPT_WINDOW_S),
  ]);
}

export async function clearLoyaltyFailures(tenantId: string, rawPhone: string, ip: string): Promise<void> {
  await clearLimit(attemptKeys(tenantId, rawPhone, ip).phone);
}

// Cliente que se identifica desde la carta con su teléfono y su email: devuelve sus
// datos públicos o un error. Aplica el freno de intentos y los registra.
export async function identifyPublicCustomer(
  tenantId: string,
  rawPhone: string,
  rawEmail: string,
  ip: string
): Promise<{ customer: { id: string; firstName: string } } | { error: NextResponse }> {
  const blocked = await loyaltyAttemptsBlocked(tenantId, rawPhone, ip);
  if (blocked) return { error: blocked };
  const customer = await findCustomerByPhoneAndEmail(tenantId, rawPhone, rawEmail);
  if (!customer) {
    await recordLoyaltyFailure(tenantId, rawPhone, ip);
    return {
      error: NextResponse.json({ error: IDENTITY_MISMATCH_MESSAGE }, { status: 403 }),
    };
  }
  await clearLoyaltyFailures(tenantId, rawPhone, ip);
  return { customer };
}

// Lo que va a sumar en cada programa con los pedidos que todavía no se entregaron
// (pendientes de cobro): mismas reglas que `applyOrderLoyalty` (productos pagados, sin
// envío, y al menos la compra mínima), pero solo para mostrarlo; no escribe nada. Cuando
// el pedido pasa a Entregado se suma de verdad y deja de contar como pendiente.
export async function getPendingProgress(
  tenantId: string,
  customerId: string
): Promise<{ programId: string; value: number }[]> {
  const integration = await prisma.tenantIntegration.findUnique({
    where: { tenantId_integrationKey: { tenantId, integrationKey: LOYALTY_KEY } },
    select: { status: true, activeFrom: true },
  });
  if (integration?.status !== "ACTIVE" || !integration.activeFrom) return [];

  const [programs, orders] = await Promise.all([
    prisma.loyaltyProgram.findMany({ where: { tenantId, status: "ACTIVE" } }),
    prisma.order.findMany({
      where: {
        tenantId,
        customerId,
        status: { in: ["PENDING", "CONFIRMED", "IN_PROGRESS", "READY"] },
        loyaltyAppliedAt: null,
        createdAt: { gte: integration.activeFrom },
      },
      select: { total: true, deliveryFee: true },
    }),
  ]);

  const result: { programId: string; value: number }[] = [];
  for (const program of programs) {
    let value = 0;
    for (const o of orders) {
      const amount = D2(Math.max(0, o.total - o.deliveryFee));
      if (amount <= 0 || amount < program.minPurchase) continue;
      value += program.type === "PURCHASES" ? 1 : amount;
    }
    if (value > 0) result.push({ programId: program.id, value: D2(value) });
  }
  return result;
}

// Lo que se le muestra a un cliente identificado: avance en cada programa activo,
// lo pendiente de cobro, beneficios disponibles y un historial corto.
export interface MyBenefitsDTO {
  firstName: string;
  progress: { programId: string; value: number; cycle: number; completed: boolean }[];
  pending: { programId: string; value: number }[];
  rewards: LoyaltyRewardDTO[];
}

export async function getMyBenefits(
  tenantId: string,
  customer: { id: string; firstName: string }
): Promise<MyBenefitsDTO> {
  const [data, pending] = await Promise.all([
    getCustomerLoyalty(tenantId, customer.id),
    getPendingProgress(tenantId, customer.id),
  ]);
  const available = data.rewards.filter((r) => r.state === "AVAILABLE");
  const history = data.rewards.filter((r) => r.state !== "AVAILABLE").slice(0, 10);
  return {
    firstName: customer.firstName,
    progress: data.progress
      .filter((p) => p.status === "ACTIVE")
      .map((p) => ({ programId: p.programId, value: p.value, cycle: p.cycle, completed: p.completed })),
    pending,
    rewards: [...available, ...history],
  };
}
