import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import type { LoyaltySurprise } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import {
  SURPRISE_MAX_BLOCK,
  SURPRISE_MAX_PER_TENANT,
  SURPRISE_MAX_PRIZES,
  type SurpriseConfig,
  type SurprisePrize,
} from "@/lib/loyalty-surprise-shared";
import {
  drawWinnerPosition,
  isOrderEligible,
  isSelected,
  locateInBlock,
  pickPrize,
  secureRng,
  type EligibilityConfig,
  type Rng,
} from "@/lib/loyalty-surprise-engine";

// Sorpresas de Fidelización (integración "surprise", que se apoya en "loyalty"). Solo server.
//
// Reglas:
//  - Participa un pedido ENTREGADO, una sola vez por sorpresa, en la misma transacción y con la
//    misma marca atómica (loyaltyAppliedAt) con la que Fidelización suma el progreso: un
//    reintento o dos procesos a la vez no pueden sortear dos veces el mismo pedido.
//  - Solo cuentan los pedidos HECHOS después de crear la sorpresa (no es retroactiva) y
//    entregados mientras la integración está activa y la sorpresa también.
//  - Por bloques: al abrir cada bloque se sortea en secreto el lugar ganador (1 a N). Hay
//    exactamente un ganador por bloque completo, todos con la misma chance, y el ganador se entera
//    en el momento en que se le entrega el pedido (no hace falta avisarle después).
//  - Por probabilidad: cada pedido tira con la chance configurada.
//  - Los sorteos de una misma sorpresa se serializan con la fila bloqueada (FOR UPDATE): dos
//    pedidos entregados a la vez no pueden pisar el lugar en el bloque ni pasar el tope de premios.
//  - El sorteo usa el generador aleatorio seguro del servidor y todo queda en el libro de
//    participaciones (LoyaltySurpriseEntry) y en el de movimientos de Fidelización.
//  - El premio es un beneficio común de Fidelización (LoyaltyReward con surpriseId): nace al
//    entregar el pedido, así que nunca se puede usar en el pedido que lo generó.

export const SURPRISE_KEY = "surprise" as const;

type Tx = Prisma.TransactionClient;

const D2 = (n: number) => Math.round(n * 100) / 100;
const DAY_MS = 24 * 60 * 60 * 1000;

// Sorpresas y Fidelización van juntas: sin Fidelización activa no hay beneficios que emitir.
export async function isSurpriseEnabled(tenantId: string): Promise<boolean> {
  const [loyalty, surprise] = await Promise.all([
    isIntegrationActive(tenantId, "loyalty"),
    isIntegrationActive(tenantId, SURPRISE_KEY),
  ]);
  return loyalty && surprise;
}

// Para las rutas del panel: 409 si el local no tiene las dos integraciones activas.
export async function surpriseGate(tenantId: string): Promise<NextResponse | null> {
  if (await isSurpriseEnabled(tenantId)) return null;
  return NextResponse.json(
    { error: "Las Sorpresas no están activas en este local." },
    { status: 409 }
  );
}

// --- Validación de lo que carga el local -------------------------------------------------

const money = z.number().finite().min(0).max(100_000_000);

const prizeSchema = z
  .object({
    type: z.enum(["FIXED", "PERCENT"]),
    value: z.number().finite().positive("El valor del premio tiene que ser mayor a 0.").max(100_000_000),
    weight: z
      .number()
      .int("La chance relativa del premio tiene que ser un número entero.")
      .min(1, "La chance relativa del premio es de al menos 1.")
      .max(1000, "La chance relativa del premio es de hasta 1.000."),
  })
  .superRefine((p, ctx) => {
    if (p.type === "PERCENT" && p.value > 100) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "El porcentaje del premio no puede pasar de 100." });
    }
  });

export const surpriseInputSchema = z
  .object({
    name: z.string().trim().min(1, "Poné un nombre a la sorpresa.").max(60, "El nombre es muy largo."),
    mode: z.enum(["EVERY_N", "CHANCE"]),
    everyN: z.number().int("La cantidad de pedidos tiene que ser un número entero.").nullable(),
    chancePercent: z.number().finite().nullable(),
    minPurchase: money,
    orderTypes: z.array(z.enum(["PICKUP", "DELIVERY"])).max(2),
    orderDays: z.array(z.number().int().min(0).max(6)).max(7),
    prizes: z
      .array(prizeSchema)
      .min(1, "Cargá al menos un premio.")
      .max(SURPRISE_MAX_PRIZES, `Podés cargar hasta ${SURPRISE_MAX_PRIZES} premios.`),
    minRedeem: money,
    validDays: z
      .number()
      .int("La vigencia son días enteros.")
      .min(1, "La vigencia es de al menos 1 día.")
      .max(365, "La vigencia máxima es 365 días."),
    enabledDays: z.array(z.number().int().min(0).max(6)).max(7),
    maxRewards: z.number().int("El tope de premios tiene que ser un número entero.").min(1, "El tope de premios es de al menos 1.").max(1_000_000).nullable(),
    maxPerCustomer: z.number().int("El tope por cliente tiene que ser un número entero.").min(1, "El tope por cliente es de al menos 1.").max(1000).nullable(),
    terms: z.string().trim().max(800, "Las bases y condiciones son muy largas (hasta 800 letras).").nullable(),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha de fin no es válida.").nullable(),
  })
  .superRefine((s, ctx) => {
    if (s.mode === "EVERY_N") {
      if (s.everyN == null || s.everyN < 2 || s.everyN > SURPRISE_MAX_BLOCK) {
        ctx.addIssue({
          code: "custom",
          path: ["everyN"],
          message: `La cantidad de pedidos por bloque va de 2 a ${SURPRISE_MAX_BLOCK.toLocaleString("es-AR")}.`,
        });
      }
    } else if (s.chancePercent == null || s.chancePercent < 0.001 || s.chancePercent > 100) {
      ctx.addIssue({ code: "custom", path: ["chancePercent"], message: "La chance va de 0,001% a 100%." });
    }
  });

export type SurpriseInput = z.infer<typeof surpriseInputSchema>;

// Fecha YYYY-MM-DD real (no 2026-02-31) → fin de ese día en horario de Argentina.
export function endOfArDay(endsOn: string): Date | null {
  // Si el día no existe (2026-02-31), JS lo corre al mes siguiente y la fecha de vuelta no coincide.
  const noon = new Date(`${endsOn}T12:00:00Z`);
  if (Number.isNaN(noon.getTime()) || noon.toISOString().slice(0, 10) !== endsOn) return null;
  return new Date(`${endsOn}T23:59:59.999-03:00`);
}

export function arToday(now = new Date()): string {
  return new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function normalizeDays(days: number[]): number[] {
  const set = [...new Set(days)].sort((a, b) => a - b);
  return set.length === 7 ? [] : set;
}

// Premios guardados (JSON) → lista tipada; descarta lo ilegible.
export function parsePrizes(raw: Prisma.JsonValue): SurprisePrize[] {
  if (!Array.isArray(raw)) return [];
  const out: SurprisePrize[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object" || Array.isArray(p)) continue;
    const { type, value, weight } = p as Record<string, unknown>;
    if ((type === "FIXED" || type === "PERCENT") && typeof value === "number" && value > 0 && typeof weight === "number" && weight >= 1) {
      out.push({ type, value, weight });
    }
  }
  return out;
}

export function toConfig(s: LoyaltySurprise): SurpriseConfig {
  return {
    name: s.name,
    mode: s.mode,
    everyN: s.everyN,
    chancePercent: s.chancePercent,
    minPurchase: s.minPurchase,
    orderTypes: s.orderTypes,
    orderDays: s.orderDays,
    prizes: parsePrizes(s.prizes),
    minRedeem: s.minRedeem,
    validDays: s.validDays,
    enabledDays: s.enabledDays,
    maxRewards: s.maxRewards,
    maxPerCustomer: s.maxPerCustomer,
    terms: s.terms,
    endsOn: s.endsAt ? new Date(s.endsAt.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10) : null,
  };
}

export function toEligibility(s: Pick<LoyaltySurprise, "startsAt" | "endsAt" | "minPurchase" | "orderTypes" | "orderDays">): EligibilityConfig {
  return {
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    minPurchase: s.minPurchase,
    orderTypes: s.orderTypes,
    orderDays: s.orderDays,
  };
}

// --- Alta, edición y estado ---------------------------------------------------------------

export type SurpriseResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

function dataFromInput(input: SurpriseInput) {
  const endsAt = input.endsOn ? endOfArDay(input.endsOn) : null;
  return {
    endsAt,
    data: {
      name: input.name,
      mode: input.mode,
      everyN: input.mode === "EVERY_N" ? input.everyN : null,
      chancePercent: input.mode === "CHANCE" ? input.chancePercent : null,
      minPurchase: input.minPurchase,
      orderTypes: [...new Set(input.orderTypes)],
      orderDays: normalizeDays(input.orderDays),
      prizes: input.prizes as unknown as Prisma.InputJsonValue,
      minRedeem: input.minRedeem,
      validDays: input.validDays,
      enabledDays: normalizeDays(input.enabledDays),
      maxRewards: input.maxRewards,
      maxPerCustomer: input.maxPerCustomer,
      terms: input.terms && input.terms.length > 0 ? input.terms : null,
    },
  };
}

function checkEndsOn(input: SurpriseInput, now: Date): string | null {
  if (!input.endsOn) return null;
  if (!endOfArDay(input.endsOn)) return "La fecha de fin no es válida.";
  if (input.endsOn < arToday(now)) return "La fecha de fin ya pasó.";
  return null;
}

export async function createSurprise(tenantId: string, input: SurpriseInput): Promise<SurpriseResult<{ id: string }>> {
  const now = new Date();
  const dateError = checkEndsOn(input, now);
  if (dateError) return fail(400, dateError);
  if ((await prisma.loyaltySurprise.count({ where: { tenantId } })) >= SURPRISE_MAX_PER_TENANT) {
    return fail(409, `Llegaste al máximo de ${SURPRISE_MAX_PER_TENANT} sorpresas.`);
  }
  const { data, endsAt } = dataFromInput(input);
  const created = await prisma.loyaltySurprise.create({
    data: { ...data, endsAt, tenantId, startsAt: now },
    select: { id: true },
  });
  return { ok: true, data: { id: created.id } };
}

// Edita una sorpresa. Una vez que participó algún pedido no se cambia la forma de sortear ni el
// tamaño del bloque: la numeración de los bloques dejaría de tener sentido. Los premios ya
// emitidos no cambian (tienen su propio snapshot).
export async function updateSurprise(tenantId: string, id: string, input: SurpriseInput): Promise<SurpriseResult> {
  const existing = await prisma.loyaltySurprise.findFirst({ where: { id, tenantId } });
  if (!existing) return fail(404, "La sorpresa no existe.");
  if (existing.status === "FINISHED") return fail(409, "La sorpresa está finalizada y no se puede editar.");
  const dateError = checkEndsOn(input, new Date());
  if (dateError) return fail(400, dateError);
  if (existing.entriesCount > 0 && (input.mode !== existing.mode || (input.mode === "EVERY_N" && input.everyN !== existing.everyN))) {
    return fail(409, "Ya participaron pedidos: no se puede cambiar la forma de sortear ni el tamaño del bloque. Creá otra sorpresa.");
  }
  const { data, endsAt } = dataFromInput(input);
  await prisma.loyaltySurprise.update({ where: { id }, data: { ...data, endsAt } });
  return { ok: true, data: undefined };
}

export type SurpriseAction = "pause" | "resume" | "finish";

export async function changeSurpriseStatus(tenantId: string, id: string, action: SurpriseAction): Promise<SurpriseResult> {
  const existing = await prisma.loyaltySurprise.findFirst({ where: { id, tenantId } });
  if (!existing) return fail(404, "La sorpresa no existe.");
  if (existing.status === "FINISHED") return fail(409, "La sorpresa ya está finalizada.");
  const next = action === "pause" ? "PAUSED" : action === "resume" ? "ACTIVE" : "FINISHED";
  if (existing.status === next) return { ok: true, data: undefined };
  await prisma.loyaltySurprise.update({ where: { id }, data: { status: next } });
  return { ok: true, data: undefined };
}

// Solo se borra una sorpresa sin actividad; si ya tuvo pedidos participando se finaliza (el
// libro no se pierde).
export async function deleteSurprise(tenantId: string, id: string): Promise<SurpriseResult> {
  const existing = await prisma.loyaltySurprise.findFirst({ where: { id, tenantId } });
  if (!existing) return fail(404, "La sorpresa no existe.");
  const rewards = await prisma.loyaltyReward.count({ where: { surpriseId: id } });
  if (existing.entriesCount > 0 || rewards > 0) {
    return fail(409, "Esta sorpresa ya tuvo actividad: no se puede borrar, pero podés finalizarla.");
  }
  await prisma.loyaltySurprise.delete({ where: { id } });
  return { ok: true, data: undefined };
}

// --- El sorteo (al entregar un pedido) ----------------------------------------------------

// Desde cuándo está activa la integración de Sorpresas en este local (null = no está activa).
export async function surpriseActiveFrom(tenantId: string): Promise<Date | null> {
  const row = await prisma.tenantIntegration.findUnique({
    where: { tenantId_integrationKey: { tenantId, integrationKey: SURPRISE_KEY } },
    select: { status: true, activeFrom: true },
  });
  return row?.status === "ACTIVE" ? (row.activeFrom ?? null) : null;
}

export interface SurpriseOrderContext {
  tenantId: string;
  orderId: string;
  customerId: string;
  // Lo pagado en productos (total menos envío).
  amount: number;
  orderType: string;
  createdAt: Date;
  deliveredAt: Date;
}

export interface SurpriseDrawResult {
  // Sorpresas en las que participó el pedido y premios que emitió.
  entered: number;
  won: number;
}

// Sortea el pedido en cada sorpresa activa en la que participa. Va DENTRO de la transacción de
// Fidelización (`applyOrderLoyalty`), que ya garantiza que el pedido se procesa una sola vez.
export async function drawOrderSurprises(
  tx: Tx,
  ctx: SurpriseOrderContext,
  integrationActiveFrom: Date | null,
  rng: Rng = secureRng
): Promise<SurpriseDrawResult> {
  const result: SurpriseDrawResult = { entered: 0, won: 0 };
  // Solo los pedidos entregados mientras la integración está activa.
  if (!integrationActiveFrom || ctx.deliveredAt.getTime() < integrationActiveFrom.getTime()) return result;

  const candidates = await tx.loyaltySurprise.findMany({
    where: { tenantId: ctx.tenantId, status: "ACTIVE", startsAt: { lte: ctx.createdAt } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });

  for (const { id } of candidates) {
    // Fila bloqueada hasta el fin de la transacción: los sorteos de esta sorpresa se hacen de a
    // uno. Después se vuelve a leer, así se ve lo último (estado, topes, premios).
    await tx.$queryRaw`SELECT "id" FROM "LoyaltySurprise" WHERE "id" = ${id} FOR UPDATE`;
    const s = await tx.loyaltySurprise.findUnique({ where: { id } });
    if (!s || s.status !== "ACTIVE") continue;

    const eligible = isOrderEligible(toEligibility(s), {
      customerId: ctx.customerId,
      amount: ctx.amount,
      orderType: ctx.orderType,
      createdAt: ctx.createdAt,
    });
    if (!eligible.ok) continue;

    // Idempotencia extra: un pedido participa una sola vez por sorpresa.
    const already = await tx.loyaltySurpriseEntry.findUnique({
      where: { surpriseId_orderId: { surpriseId: s.id, orderId: ctx.orderId } },
      select: { id: true },
    });
    if (already) continue;

    let block: number | null = null;
    let position: number | null = null;
    let winnerPosition: number | undefined;
    if (s.mode === "EVERY_N" && s.everyN) {
      const where = locateInBlock(s.entriesCount, s.everyN);
      block = where.block;
      position = where.position;
      const row =
        (await tx.loyaltySurpriseBlock.findUnique({ where: { surpriseId_block: { surpriseId: s.id, block } } })) ??
        (await tx.loyaltySurpriseBlock.create({
          data: { surpriseId: s.id, block, winnerPosition: drawWinnerPosition(s.everyN, rng) },
        }));
      winnerPosition = row.winnerPosition;
    }

    const selected = isSelected(s.mode, { position: position ?? undefined, winnerPosition, chancePercent: s.chancePercent }, rng);

    let outcome: "LOST" | "WON" | "BLOCKED" = "LOST";
    let note: string | null = null;
    let rewardId: string | null = null;

    if (selected) {
      const prizes = parsePrizes(s.prizes);
      const issued = await tx.loyaltyReward.count({ where: { surpriseId: s.id, status: { not: "CANCELLED" } } });
      const mine =
        s.maxPerCustomer != null
          ? await tx.loyaltyReward.count({
              where: { surpriseId: s.id, customerId: ctx.customerId, status: { not: "CANCELLED" } },
            })
          : 0;
      if (prizes.length === 0) {
        outcome = "BLOCKED";
        note = "La sorpresa no tiene premios válidos";
      } else if (s.maxRewards != null && issued >= s.maxRewards) {
        outcome = "BLOCKED";
        note = "Se agotó el tope de premios";
      } else if (s.maxPerCustomer != null && mine >= s.maxPerCustomer) {
        outcome = "BLOCKED";
        note = "El cliente ya llegó al tope de premios por cliente";
      } else {
        const prize = pickPrize(prizes, rng);
        const now = new Date();
        const reward = await tx.loyaltyReward.create({
          data: {
            surpriseId: s.id,
            customerId: ctx.customerId,
            programName: s.name,
            rewardType: prize.type,
            rewardValue: prize.value,
            minRedeem: s.minRedeem,
            enabledDays: s.enabledDays,
            issuedAt: now,
            expiresAt: new Date(now.getTime() + s.validDays * DAY_MS),
            earnedOrderId: ctx.orderId,
          },
          select: { id: true },
        });
        await tx.loyaltyTransaction.create({
          data: {
            tenantId: ctx.tenantId,
            customerId: ctx.customerId,
            rewardId: reward.id,
            orderId: ctx.orderId,
            type: "ISSUE",
            amount: prize.value,
            note: `Sorpresa «${s.name}»`,
          },
        });
        outcome = "WON";
        rewardId = reward.id;
        result.won++;
      }
    }

    await tx.loyaltySurpriseEntry.create({
      data: {
        surpriseId: s.id,
        orderId: ctx.orderId,
        customerId: ctx.customerId,
        block,
        position,
        outcome,
        note,
        rewardId,
      },
    });
    await tx.loyaltySurprise.update({ where: { id: s.id }, data: { entriesCount: { increment: 1 } } });
    result.entered++;
  }
  return result;
}

// --- Anular lo que un pedido ganó ---------------------------------------------------------

// Premios de sorpresa que generó un pedido (para la anulación de Fidelización).
export async function findOrderSurpriseRewards(tx: Tx, tenantId: string, orderId: string) {
  return tx.loyaltyReward.findMany({
    where: { earnedOrderId: orderId, surpriseId: { not: null }, customer: { tenantId } },
  });
}

// Los premios de sorpresa que generó el pedido y todavía no se usaron se anulan; los que ya se
// usaron quedan como están (el cliente ya los aprovechó). El pedido sigue contando en el
// bloque: no se vuelve a sortear.
export async function cancelOrderSurpriseRewards(
  tx: Tx,
  opts: { tenantId: string; orderId: string; note: string; rewards: { id: string; customerId: string; status: string; rewardValue: number }[] }
): Promise<{ cancelled: number; kept: number }> {
  let cancelled = 0;
  let kept = 0;
  const now = new Date();
  for (const r of opts.rewards) {
    if (r.status === "USED") {
      kept++;
      continue;
    }
    if (r.status !== "AVAILABLE") continue;
    const res = await tx.loyaltyReward.updateMany({
      where: { id: r.id, status: "AVAILABLE" },
      data: { status: "CANCELLED", cancelledAt: now, cancelReason: `Pedido anulado: ${opts.note}` },
    });
    if (res.count === 0) continue;
    await tx.loyaltyTransaction.create({
      data: {
        tenantId: opts.tenantId,
        customerId: r.customerId,
        rewardId: r.id,
        orderId: opts.orderId,
        type: "CANCEL",
        amount: D2(r.rewardValue),
        note: opts.note,
      },
    });
    cancelled++;
  }
  return { cancelled, kept };
}
