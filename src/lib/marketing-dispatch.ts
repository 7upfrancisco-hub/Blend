import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logMarketingAudit } from "@/lib/marketing-audit";
import { channelUnavailableText } from "@/lib/marketing-shared";
import { exclusionReason, type CustomerFacts } from "@/lib/marketing-segments-engine";
import { getProvider } from "@/lib/marketing-provider";
import { unsubscribePostUrl, unsubscribeUrl } from "@/lib/marketing-unsubscribe";
import { setConsent } from "@/lib/marketing-consent";
import { loadContext, resolveCampaignAudience, reviewCampaign } from "@/lib/marketing-campaigns";
import { canTransition, describeOffer, renderTemplate } from "@/lib/marketing-campaigns-shared";
import {
  BATCH_SIZE,
  DAILY_SEND_LIMIT,
  MAX_ATTEMPTS,
  MAX_SCHEDULE_DAYS,
  arDayStart,
  isQuietHour,
  retryDelayMs,
} from "@/lib/marketing-policy";

// Núcleo de envío de Blend Marketing, independiente del proveedor. Solo server.
//
// Confirmar una campaña congela a sus destinatarios; después una corrida de envío (`runDispatch`)
// los va procesando. Reglas que cumple en cada paso:
//  - Antes de CADA mensaje se vuelve a comprobar el consentimiento actual: una baja posterior a la
//    confirmación impide el envío.
//  - Un mensaje por destinatario (recipientId único) y un cupón por destinatario (couponId único):
//    un reintento nunca duplica ninguno de los dos, y el proveedor recibe siempre la misma
//    clave de idempotencia.
//  - Pausar o cancelar corta el envío en el siguiente mensaje.
//  - Respeta el presupuesto, el horario de silencio y el tope diario GLOBAL de Blend (100 mails por
//    día entre todos los locales, los primeros que lleguen).
// Sin proveedor registrado para el canal (hoy, siempre) no se puede confirmar ni enviar nada.

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

class ConflictError extends Error {}

const DAY_MS = 24 * 60 * 60 * 1000;

// --- Cambios de estado ------------------------------------------------------------------------------------

type Status = Prisma.MarketingCampaignGetPayload<object>["status"];

async function changeStatus(
  tenantId: string,
  actor: string | null,
  campaignId: string,
  to: Status,
  allowedFrom: Status[],
  notAllowedMessage: string
): Promise<ActionResult<{ from: Status }>> {
  const before = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!before) return fail(404, "La campaña no existe.");
  if (!allowedFrom.includes(before.status) || !canTransition(before.status, to)) {
    return fail(409, notAllowedMessage);
  }
  const res = await prisma.marketingCampaign.updateMany({
    where: { id: campaignId, tenantId, status: before.status },
    data: { status: to, updatedBy: actor },
  });
  if (res.count === 0) return fail(409, "La campaña cambió de estado mientras la tocabas. Actualizá la pantalla.");
  await logMarketingAudit({
    tenantId, actor, action: "campaign.status", entityType: "campaign", entityId: campaignId,
    details: { from: before.status, to },
  });
  return { ok: true, data: { from: before.status } };
}

// Pausa: el envío se corta en el próximo mensaje. Lo ya enviado queda enviado y sus cupones siguen valiendo.
export function pauseCampaign(tenantId: string, actor: string | null, campaignId: string) {
  return changeStatus(tenantId, actor, campaignId, "PAUSED", ["SCHEDULED", "SENDING"], "Solo se puede pausar una campaña que está por enviarse o enviándose.");
}

export function resumeCampaign(tenantId: string, actor: string | null, campaignId: string) {
  return changeStatus(tenantId, actor, campaignId, "SENDING", ["PAUSED"], "Solo se puede reanudar una campaña pausada.");
}

// --- Confirmación: congela a los destinatarios ----------------------------------------------------------------

// Valida la fecha de un envío programado: a futuro, hasta MAX_SCHEDULE_DAYS días y en horario de envío.
function checkSchedule(scheduledAt: Date, now: Date): string | null {
  if (Number.isNaN(scheduledAt.getTime())) return "La fecha de envío no es válida.";
  if (scheduledAt.getTime() <= now.getTime()) return "La fecha de envío tiene que ser a futuro.";
  if (scheduledAt.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * DAY_MS) {
    return `Solo se puede programar hasta ${MAX_SCHEDULE_DAYS} días adelante.`;
  }
  if (isQuietHour(scheduledAt)) return "Elegí un horario entre las 08:00 y las 21:59: de noche no se envía.";
  return null;
}

export async function confirmCampaign(
  tenantId: string,
  actor: string | null,
  campaignId: string,
  now: Date = new Date(),
  // Envío programado: no sale antes de esa fecha. Sin fecha (o en el pasado inmediato) sale ya.
  opts: { scheduledAt?: Date | null } = {}
): Promise<ActionResult<{ recipients: number; eligible: number; scheduledAt: Date | null }>> {
  const scheduledAt = opts.scheduledAt ?? null;
  if (scheduledAt) {
    const bad = checkSchedule(scheduledAt, now);
    if (bad) return fail(400, bad);
  }
  const row = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!row) return fail(404, "La campaña no existe.");
  if (!canTransition(row.status, "SCHEDULED")) return fail(409, "Solo se puede confirmar una campaña en borrador.");
  if (!getProvider(row.channel)) {
    return fail(409, `${channelUnavailableText(row.channel)}, así que todavía no se pueden enviar campañas.`);
  }

  // Misma revisión que ve el local: si hay algo por resolver, no se confirma.
  const review = await reviewCampaign(tenantId, campaignId, now);
  if (!review) return fail(404, "La campaña no existe.");
  if (!review.canSend) return fail(409, review.sendBlockedReason || "La campaña todavía tiene cosas por resolver.");

  const audience = await resolveCampaignAudience(tenantId, row, now);
  if (!audience.ok) return fail(409, audience.error);
  const { composed, resolved } = audience;

  // Foto del consentimiento de cada cliente en este momento.
  const consents = await prisma.marketingConsent.findMany({
    where: { tenantId, channel: row.channel, customerId: { in: composed.matched.map((c) => c.id) } },
    select: { customerId: true, status: true, source: true, changedAt: true },
  });
  const snapshot = new Map(consents.map((c) => [c.customerId, c]));
  const reasons = new Map(resolved.excluded.map((e) => [e.customerId, e.reason]));
  const data = composed.matched.map((c) => {
    const snap = snapshot.get(c.id);
    return {
      tenantId,
      campaignId,
      customerId: c.id,
      channel: row.channel,
      eligible: !reasons.has(c.id),
      exclusionReason: reasons.get(c.id) ?? null,
      consentStatus: snap?.status ?? null,
      consentSource: snap?.source ?? null,
      consentChangedAt: snap?.changedAt ?? null,
    };
  });

  try {
    await prisma.$transaction(
      async (tx) => {
        // Solo si sigue en borrador: dos confirmaciones a la vez no congelan dos veces.
        const res = await tx.marketingCampaign.updateMany({
          where: { id: campaignId, tenantId, status: "DRAFT" },
          data: { status: "SCHEDULED", frozenAt: now, scheduledAt, updatedBy: actor },
        });
        if (res.count === 0) throw new ConflictError();
        for (let i = 0; i < data.length; i += 1000) {
          await tx.marketingCampaignRecipient.createMany({ data: data.slice(i, i + 1000) });
        }
        await logMarketingAudit(
          {
            tenantId, actor, action: "campaign.status", entityType: "campaign", entityId: campaignId,
            details: {
              from: "DRAFT",
              to: "SCHEDULED",
              recipients: data.length,
              eligible: resolved.eligible.length,
              scheduledAt: scheduledAt?.toISOString() ?? null,
            },
          },
          tx
        );
      },
      { maxWait: 10_000, timeout: 60_000 }
    );
  } catch (err) {
    if (err instanceof ConflictError) return fail(409, "La campaña ya no está en borrador.");
    throw err;
  }
  return { ok: true, data: { recipients: data.length, eligible: resolved.eligible.length, scheduledAt } };
}

// Cambia la fecha de una campaña confirmada que todavía no empezó a enviarse. null = que salga ya.
export async function rescheduleCampaign(
  tenantId: string,
  actor: string | null,
  campaignId: string,
  scheduledAt: Date | null,
  now: Date = new Date()
): Promise<ActionResult<{ scheduledAt: Date | null }>> {
  if (scheduledAt) {
    const bad = checkSchedule(scheduledAt, now);
    if (bad) return fail(400, bad);
  }
  const before = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!before) return fail(404, "La campaña no existe.");
  if (before.status !== "SCHEDULED") {
    return fail(409, "Solo se puede cambiar la fecha de una campaña programada que todavía no empezó a enviarse.");
  }
  const res = await prisma.marketingCampaign.updateMany({
    where: { id: campaignId, tenantId, status: "SCHEDULED" },
    data: { scheduledAt, updatedBy: actor },
  });
  if (res.count === 0) return fail(409, "La campaña cambió de estado mientras la tocabas. Actualizá la pantalla.");
  await logMarketingAudit({
    tenantId, actor, action: "campaign.reschedule", entityType: "campaign", entityId: campaignId,
    details: { from: before.scheduledAt?.toISOString() ?? null, to: scheduledAt?.toISOString() ?? null },
  });
  return { ok: true, data: { scheduledAt } };
}

// --- Envío ----------------------------------------------------------------------------------------------------------

export interface DispatchOptions {
  now?: Date;
  batchSize?: number;
  dailyLimit?: number;
  // Para pruebas: ignora el horario de silencio.
  ignoreQuietHours?: boolean;
}

export interface DispatchResult {
  sent: number;
  failed: number;
  skipped: number;
  // Mensajes que fallaron pero se van a reintentar.
  retrying: number;
  // Por qué se cortó la corrida; null = terminó su tanda (puede quedar trabajo para la próxima).
  stopped: null | "not_active" | "no_provider" | "quiet_hours" | "daily_limit" | "paused" | "cancelled" | "scheduled_later";
  // La campaña quedó terminada en esta corrida.
  finished: boolean;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin 0, O, 1, I: se pueden dictar por teléfono

function randomCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "long" });
}

const SKIP_REASONS = new Set(["revoked", "no_consent", "no_email", "invalid_email", "invalid_phone"]);

export async function runDispatch(
  tenantId: string,
  campaignId: string,
  opts: DispatchOptions = {}
): Promise<DispatchResult> {
  const now = opts.now ?? new Date();
  const result: DispatchResult = { sent: 0, failed: 0, skipped: 0, retrying: 0, stopped: null, finished: false };

  const campaign = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!campaign || (campaign.status !== "SCHEDULED" && campaign.status !== "SENDING")) {
    return { ...result, stopped: "not_active" };
  }
  // Programada para más adelante: no sale antes de su fecha.
  if (campaign.scheduledAt && campaign.scheduledAt.getTime() > now.getTime()) {
    return { ...result, stopped: "scheduled_later" };
  }
  const provider = getProvider(campaign.channel);
  if (!provider) return { ...result, stopped: "no_provider" };
  if (!opts.ignoreQuietHours && isQuietHour(now)) return { ...result, stopped: "quiet_hours" };

  if (campaign.status === "SCHEDULED") {
    const res = await prisma.marketingCampaign.updateMany({
      where: { id: campaignId, tenantId, status: "SCHEDULED" },
      data: { status: "SENDING" },
    });
    if (res.count > 0) {
      await logMarketingAudit({
        tenantId, actor: null, action: "campaign.status", entityType: "campaign", entityId: campaignId,
        details: { from: "SCHEDULED", to: "SENDING" },
      });
    }
  }

  const context = await loadContext(tenantId);
  const dailyLimit = opts.dailyLimit ?? DAILY_SEND_LIMIT;
  // Tope GLOBAL: se cuentan los mails enviados hoy por todos los locales, no solo por este.
  let sentToday = await countSentToday(now);
  let sinceCount = 0;
  const hasOffer = campaign.offerType !== "NONE" && campaign.offerValue !== null;
  const offerText = describeOffer(campaign);

  const candidates = await prisma.marketingCampaignRecipient.findMany({
    where: {
      campaignId,
      tenantId,
      eligible: true,
      OR: [
        { message: { is: null } },
        { message: { is: { status: "QUEUED", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] } } },
      ],
    },
    include: { customer: { select: { firstName: true, lastName: true, email: true, phone: true } }, message: true },
    // Los destinatarios se crean juntos (misma fecha): el desempate por id hace que el orden de envío
    // sea siempre el mismo, también cuando se reanuda o se reintenta.
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: opts.batchSize ?? BATCH_SIZE,
  });

  for (const r of candidates) {
    // Pausar o cancelar corta el envío en el siguiente mensaje.
    const fresh = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId }, select: { status: true } });
    if (fresh?.status !== "SENDING") {
      result.stopped = fresh?.status === "PAUSED" ? "paused" : fresh?.status === "CANCELLED" ? "cancelled" : "not_active";
      break;
    }
    // Otras corridas (de este local o de otro) también están enviando: se vuelve a contar cada
    // tanto, y en cada mensaje cuando ya falta poco, para no pasarse del tope.
    if (++sinceCount >= 10 || sentToday + 10 >= dailyLimit) {
      sentToday = await countSentToday(now);
      sinceCount = 0;
    }
    if (sentToday >= dailyLimit) {
      result.stopped = "daily_limit";
      break;
    }

    // Un mensaje por destinatario: si ya existía, es un reintento y se reutiliza. Si dos corridas
    // simultáneas (por ejemplo la que arranca al confirmar y un «Enviar ahora») llegan al mismo
    // destinatario a la vez, una crea el mensaje y la otra pierde por el índice único: esa lo deja
    // en manos de la primera y sigue con el siguiente.
    let message = r.message;
    if (!message) {
      try {
        message = await prisma.marketingMessage.create({
          data: { tenantId, campaignId, recipientId: r.id, channel: campaign.channel },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue;
        throw err;
      }
    }

    const claimedMessage = message;
    const skip = async (reason: string) => {
      await prisma.marketingMessage.update({
        where: { id: claimedMessage.id },
        data: { status: "SKIPPED", skipReason: reason, nextAttemptAt: null },
      });
      result.skipped++;
    };

    // 1) El consentimiento y el contacto de AHORA, no los de cuando se congeló la lista.
    const current = await prisma.marketingConsent.findUnique({
      where: { customerId_channel: { customerId: r.customerId, channel: campaign.channel } },
      select: { status: true },
    });
    const facts: CustomerFacts = {
      id: r.customerId,
      firstName: r.customer.firstName,
      lastName: r.customer.lastName,
      email: r.customer.email,
      phone: r.customer.phone,
      orders: [],
      consent: current ? { [campaign.channel]: current.status } : {},
    };
    const blocked = exclusionReason(facts, campaign.channel);
    if (blocked !== null && SKIP_REASONS.has(blocked)) {
      await skip(blocked);
      continue;
    }

    // 2) Presupuesto: con descuento fijo, cada cupón nuevo es plata comprometida.
    if (hasOffer && campaign.offerType === "FIXED" && campaign.budgetCap !== null && !r.couponId) {
      // Un cupón anulado por un envío fallido libera su lugar en el presupuesto.
      const issued = await prisma.marketingCampaignRecipient.count({
        where: { campaignId, couponId: { not: null }, coupon: { is: { active: true } } },
      });
      if ((issued + 1) * (campaign.offerValue ?? 0) > campaign.budgetCap) {
        await skip("budget");
        continue;
      }
    }

    // 3) Reservar el intento: si otra corrida ya lo tomó, este mensaje no se toca.
    const claimed = await prisma.marketingMessage.updateMany({
      where: { id: message.id, status: "QUEUED", attempts: message.attempts },
      data: { attempts: message.attempts + 1 },
    });
    if (claimed.count === 0) continue;
    const attempts = message.attempts + 1;

    // 4) Cupón personal: se emite una sola vez por destinatario, aunque el envío se reintente.
    let couponId: string | null = null;
    let couponCode = "";
    let couponExpires: Date | null = null;
    if (hasOffer) {
      const coupon = await ensureCoupon(tenantId, campaign, r, now);
      couponId = coupon.id;
      couponCode = coupon.code;
      couponExpires = coupon.expiresAt;
    }

    // 5) Mensaje armado para este cliente.
    const values = {
      nombre: r.customer.firstName,
      local: context.storeName,
      cupon: couponCode,
      descuento: offerText ?? "",
      vence: couponExpires ? formatDate(couponExpires) : "",
      enlace: `${context.menuUrl}?c=${campaignId}`,
    };
    const subject = campaign.subject ? renderTemplate(campaign.subject, values) : null;
    const body = renderTemplate(campaign.body, values);

    let sendResult;
    try {
      sendResult = await provider.send({
        to: { email: r.customer.email, phone: r.customer.phone },
        subject,
        body,
        // Mismo en cada reintento: el proveedor no envía dos veces.
        idempotencyKey: message.id,
        fromName: context.storeName,
        // Todo mensaje lleva su enlace de baja: no es opcional.
        unsubscribeUrl: unsubscribeUrl(message.id),
        unsubscribePostUrl: unsubscribePostUrl(message.id),
      });
    } catch {
      sendResult = { ok: false as const, retryable: true, errorCode: "provider_exception" };
    }

    if (sendResult.ok) {
      await prisma.marketingMessage.update({
        where: { id: message.id },
        data: { status: "SENT", providerId: sendResult.providerId, sentAt: now, errorCode: null, nextAttemptAt: null },
      });
      result.sent++;
      sentToday++;
    } else if (sendResult.retryable && attempts < MAX_ATTEMPTS) {
      await prisma.marketingMessage.update({
        where: { id: message.id },
        data: { errorCode: sendResult.errorCode, nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)) },
      });
      result.retrying++;
    } else {
      await prisma.marketingMessage.update({
        where: { id: message.id },
        data: { status: "FAILED", errorCode: sendResult.errorCode, nextAttemptAt: null },
      });
      // Si el mensaje no llegó, el cupón no se entregó: se anula para que no quede un código vivo
      // que el cliente nunca recibió.
      if (couponId) await prisma.coupon.updateMany({ where: { id: couponId, tenantId }, data: { active: false } });
      result.failed++;
    }
  }

  // ¿Quedó algo por enviar o reintentar? Si no, la campaña terminó.
  if (result.stopped === null) {
    const pending = await prisma.marketingCampaignRecipient.count({
      where: { campaignId, tenantId, eligible: true, OR: [{ message: { is: null } }, { message: { is: { status: "QUEUED" } } }] },
    });
    if (pending === 0) {
      const [okCount, failedCount] = await Promise.all([
        prisma.marketingMessage.count({ where: { campaignId, status: { in: ["SENT", "DELIVERED"] } } }),
        prisma.marketingMessage.count({ where: { campaignId, status: "FAILED" } }),
      ]);
      const to: Status = okCount === 0 && failedCount > 0 ? "FAILED" : "FINISHED";
      const res = await prisma.marketingCampaign.updateMany({
        where: { id: campaignId, tenantId, status: "SENDING" },
        data: { status: to, finishedAt: now },
      });
      if (res.count > 0) {
        result.finished = true;
        await logMarketingAudit({
          tenantId, actor: null, action: "campaign.status", entityType: "campaign", entityId: campaignId,
          details: { from: "SENDING", to, sent: okCount, failed: failedCount },
        });
      }
    }
  }
  return result;
}

// Emite (o recupera) el cupón personal de un destinatario. Dentro de una transacción y con el
// couponId del destinatario como candado: dos corridas simultáneas no crean dos cupones.
async function ensureCoupon(
  tenantId: string,
  campaign: Prisma.MarketingCampaignGetPayload<object>,
  recipient: { id: string; couponId: string | null; customer: { phone: string } },
  now: Date
): Promise<{ id: string; code: string; expiresAt: Date | null }> {
  if (recipient.couponId) {
    const existing = await prisma.coupon.findFirstOrThrow({ where: { id: recipient.couponId, tenantId } });
    return { id: existing.id, code: existing.code, expiresAt: existing.expiresAt };
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const coupon = await tx.coupon.create({
          data: {
            tenantId,
            code: randomCode(),
            discountType: campaign.offerType === "PERCENT" ? "PERCENT" : "FIXED",
            discountValue: campaign.offerValue ?? 0,
            expiresAt: new Date(now.getTime() + (campaign.offerValidDays ?? 7) * DAY_MS),
            campaignId: campaign.id,
            lockedPhone: recipient.customer.phone,
            minPurchase: campaign.offerMinPurchase,
          },
        });
        const claimed = await tx.marketingCampaignRecipient.updateMany({
          where: { id: recipient.id, couponId: null },
          data: { couponId: coupon.id },
        });
        // Otra corrida se le adelantó: se descarta este cupón (la transacción se deshace).
        if (claimed.count === 0) throw new ConflictError();
        return { id: coupon.id, code: coupon.code, expiresAt: coupon.expiresAt };
      });
    } catch (err) {
      if (err instanceof ConflictError) {
        const mine = await prisma.marketingCampaignRecipient.findUniqueOrThrow({
          where: { id: recipient.id },
          select: { couponId: true },
        });
        const existing = await prisma.coupon.findFirstOrThrow({ where: { id: mine.couponId ?? "", tenantId } });
        return { id: existing.id, code: existing.code, expiresAt: existing.expiresAt };
      }
      // Código repetido (muy improbable): se prueba con otro.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue;
      throw err;
    }
  }
  throw new Error("No se pudo generar un código de cupón único.");
}

// Mails enviados en el día (hora de Argentina) de `now`, entre TODOS los locales.
export async function countSentToday(now: Date): Promise<number> {
  const start = arDayStart(now);
  return prisma.marketingMessage.count({
    where: {
      status: { in: ["SENT", "DELIVERED"] },
      sentAt: { gte: start, lt: new Date(start.getTime() + DAY_MS) },
    },
  });
}

// Mensajes de una campaña que todavía están por salir o esperando un reintento.
export async function countPending(tenantId: string, campaignId: string): Promise<number> {
  return prisma.marketingCampaignRecipient.count({
    where: { campaignId, tenantId, eligible: true, OR: [{ message: { is: null } }, { message: { is: { status: "QUEUED" } } }] },
  });
}

// --- Eventos del proveedor (entregado, rebotó, spam) ------------------------------------------------------------

// Aplica un evento del proveedor a un mensaje. Es idempotente y tolera eventos repetidos o fuera de
// orden: "entregado" solo sube un mensaje enviado, y un rebote tardío no pisa un "entregado".
export async function applyProviderEvent(input: {
  providerId: string;
  event: "DELIVERED" | "FAILED" | "COMPLAINED";
  at?: Date;
  errorCode?: string;
}): Promise<{ matched: boolean; changed: boolean }> {
  const message = await prisma.marketingMessage.findFirst({ where: { providerId: input.providerId } });
  if (!message) return { matched: false, changed: false };
  const at = input.at ?? new Date();

  // Marcó el mail como spam: baja inmediata (no recibe más promociones de ese local). El mensaje
  // queda como estaba (se entregó); lo que cambia es el consentimiento, en el libro con su origen.
  if (input.event === "COMPLAINED") {
    const recipient = await prisma.marketingCampaignRecipient.findUnique({
      where: { id: message.recipientId },
      select: { customerId: true },
    });
    if (!recipient) return { matched: true, changed: false };
    const res = await setConsent({
      tenantId: message.tenantId,
      customerId: recipient.customerId,
      channel: message.channel,
      status: "REVOKED",
      source: "COMPLAINT",
      evidence: "El cliente marcó un mail de campaña como spam",
      actor: null,
    });
    return { matched: true, changed: res.ok && res.changed };
  }

  if (input.event === "DELIVERED") {
    const res = await prisma.marketingMessage.updateMany({
      where: { id: message.id, status: "SENT" },
      data: { status: "DELIVERED", deliveredAt: at },
    });
    return { matched: true, changed: res.count > 0 };
  }
  const res = await prisma.marketingMessage.updateMany({
    where: { id: message.id, status: "SENT" },
    data: { status: "FAILED", errorCode: input.errorCode ?? "bounced" },
  });
  return { matched: true, changed: res.count > 0 };
}

// --- Corrida automática ---------------------------------------------------------------------------------------------

export interface DueRunResult {
  // Campañas que se procesaron en esta corrida.
  campaigns: number;
  sent: number;
  // Por qué se cortó toda la corrida (el horario y el tope diario valen para todo Blend).
  stopped: null | "quiet_hours" | "daily_limit" | "time_budget";
}

// Lo que hace la tarea programada: envía las campañas confirmadas que ya les toca (sin fecha, o con
// fecha cumplida) y retoma las que se cortaron por el horario o por el tope diario. Va en el orden en
// que se confirmaron (las primeras tienen prioridad, sin preferencias entre locales) y se corta toda
// la corrida cuando se llega al tope diario o se acaba el tiempo. Pausadas, canceladas y terminadas
// no se tocan.
export async function processDueCampaigns(
  opts: {
    now?: Date;
    budgetMs?: number;
    ignoreQuietHours?: boolean;
    // Para pruebas: limita la corrida a estos locales.
    tenantIds?: string[];
    dailyLimit?: number;
  } = {}
): Promise<DueRunResult> {
  const now = opts.now ?? new Date();
  const out: DueRunResult = { campaigns: 0, sent: 0, stopped: null };
  if (!opts.ignoreQuietHours && isQuietHour(now)) return { ...out, stopped: "quiet_hours" };

  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 50_000;

  const due = await prisma.marketingCampaign.findMany({
    where: {
      ...(opts.tenantIds ? { tenantId: { in: opts.tenantIds } } : {}),
      status: { in: ["SCHEDULED", "SENDING"] },
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }],
    },
    select: { id: true, tenantId: true },
    orderBy: [{ frozenAt: "asc" }, { id: "asc" }],
  });

  for (const c of due) {
    out.campaigns++;
    // Tandas hasta que esta campaña termine, se frene o se acabe el tiempo.
    for (let i = 0; i < 200; i++) {
      if (Date.now() - started > budgetMs) return { ...out, stopped: "time_budget" };
      const r = await runDispatch(c.tenantId, c.id, { now, ignoreQuietHours: opts.ignoreQuietHours, dailyLimit: opts.dailyLimit });
      out.sent += r.sent;
      if (r.stopped === "daily_limit") return { ...out, stopped: "daily_limit" };
      if (r.stopped === "quiet_hours") return { ...out, stopped: "quiet_hours" };
      // Frenada por otra causa (pausa, canal sin conectar, todavía no es su fecha): sigue con la siguiente.
      if (r.stopped !== null || r.finished) break;
      // Esta tanda no movió nada: lo que queda espera su turno de reintento.
      if (r.sent + r.failed + r.skipped === 0) break;
    }
  }
  return out;
}
