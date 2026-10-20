import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { baseUrl } from "@/lib/base-url";
import { logMarketingAudit } from "@/lib/marketing-audit";
import { CONSENT_CHANNEL_LABELS, channelUnavailableText } from "@/lib/marketing-shared";
import {
  composeAudience,
  matchSegment,
  resolveAudience,
  type ComposedAudience,
  type CustomerFacts,
  type ResolvedAudience,
} from "@/lib/marketing-segments-engine";
import { frequencyCutoff } from "@/lib/marketing-policy";
import { hasProvider } from "@/lib/marketing-provider";
import { listTemplates } from "@/lib/marketing-templates";
import { loadFacts, parseStoredFilter, previewRows } from "@/lib/marketing-segments";
import type { SegmentFilter } from "@/lib/marketing-segments-shared";
import {
  BODY_MAX,
  EDITABLE_STATUSES,
  GOALS,
  MAX_EXCLUDED_SEGMENTS,
  NAME_MAX,
  OFFER_MAX_DAYS,
  SUBJECT_MAX,
  canTransition,
  validateContent,
  type CampaignDTO,
  type CampaignReviewDTO,
  type CampaignsListDTO,
  type Issue,
} from "@/lib/marketing-campaigns-shared";

// Campañas de Blend Marketing. Solo server. Todo va acotado al `tenantId` de la sesión.
//
// Una campaña se arma y se revisa acá; el envío (confirmar, enviar, pausar, reanudar) vive en
// marketing-dispatch.ts y solo funciona si hay un proveedor conectado para el canal. La audiencia
// se calcula con los datos de cada momento hasta que se confirma: ahí se congelan los destinatarios.

// --- Validación de lo que llega del navegador --------------------------------------------------------

const NAME_MESSAGE = `Poné un nombre interno a la campaña (hasta ${NAME_MAX} letras).`;
const GENERIC_MESSAGE = "Revisá los datos de la campaña: alguno no es válido.";

const id = z.string().min(1).max(60);
const money = z.number().min(0).max(1_000_000_000).nullable();

export const campaignInputSchema = z.strictObject({
  name: z.string().trim().min(1, NAME_MESSAGE).max(NAME_MAX, NAME_MESSAGE),
  goal: z.enum(GOALS as [string, ...string[]]),
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  segmentId: id.nullable(),
  excludeSegmentIds: z.array(id).max(MAX_EXCLUDED_SEGMENTS),
  subject: z.string().trim().max(SUBJECT_MAX).nullable(),
  // Un borrador puede estar incompleto: lo que falta se marca en la revisión.
  body: z.string().max(BODY_MAX),
  offerType: z.enum(["NONE", "PERCENT", "FIXED"]),
  offerValue: money,
  offerMinPurchase: money,
  offerValidDays: z.number().int().min(1).max(OFFER_MAX_DAYS).nullable(),
  budgetCap: money,
});

export type CampaignInput = z.infer<typeof campaignInputSchema>;

export function campaignValidationMessage(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? "";
  return message === NAME_MESSAGE ? message : GENERIC_MESSAGE;
}

export const cancelInputSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(3, "Anotá por qué cancelás la campaña (mínimo 3 letras).")
    .max(200, "El motivo es demasiado largo (máximo 200 letras)."),
});

// Una oferta "ninguna" no arrastra valores sueltos.
function normalize(input: CampaignInput) {
  const hasOffer = input.offerType !== "NONE";
  return {
    name: input.name,
    goal: input.goal as CampaignDTO["goal"],
    channel: input.channel,
    segmentId: input.segmentId,
    excludeSegmentIds: [...new Set(input.excludeSegmentIds)],
    subject: input.channel === "EMAIL" ? input.subject || null : null,
    body: input.body,
    offerType: input.offerType,
    offerValue: hasOffer ? input.offerValue : null,
    offerMinPurchase: hasOffer ? input.offerMinPurchase : null,
    offerValidDays: hasOffer ? input.offerValidDays : null,
    budgetCap: input.budgetCap,
  };
}

// Las audiencias elegidas tienen que ser de este local, y la principal no puede estar también excluida.
async function validateSegmentRefs(tenantId: string, data: ReturnType<typeof normalize>): Promise<string | null> {
  const wanted = [...new Set([...(data.segmentId ? [data.segmentId] : []), ...data.excludeSegmentIds])];
  if (data.segmentId && data.excludeSegmentIds.includes(data.segmentId)) {
    return "La audiencia elegida no puede estar también entre las excluidas.";
  }
  if (wanted.length === 0) return null;
  const found = await prisma.marketingSegment.count({ where: { tenantId, id: { in: wanted } } });
  return found === wanted.length ? null : "Alguna de las audiencias elegidas no existe en tu local.";
}

// --- DTO ---------------------------------------------------------------------------------------------------

type Row = Prisma.MarketingCampaignGetPayload<{ include: { segment: { select: { name: true } } } }>;

function toDTO(r: Row): CampaignDTO {
  return {
    id: r.id,
    name: r.name,
    goal: r.goal,
    status: r.status,
    channel: r.channel,
    segmentId: r.segmentId,
    segmentName: r.segment?.name ?? null,
    excludeSegmentIds: r.excludeSegmentIds,
    subject: r.subject,
    body: r.body,
    offerType: r.offerType,
    offerValue: r.offerValue,
    offerMinPurchase: r.offerMinPurchase,
    offerValidDays: r.offerValidDays,
    budgetCap: r.budgetCap,
    cancelReason: r.cancelReason,
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    frozenAt: r.frozenAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy,
  };
}

const INCLUDE = { segment: { select: { name: true } } } as const;

export type CampaignResult =
  | { ok: true; campaign: CampaignDTO }
  | { ok: false; status: number; error: string };

const NAME_TAKEN = "Ya tenés una campaña con ese nombre.";

function isNameConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

// --- Listado ------------------------------------------------------------------------------------------------

export async function loadContext(tenantId: string) {
  const [tenant, settings] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true, name: true } }),
    prisma.settings.findUnique({ where: { tenantId }, select: { storeName: true } }),
  ]);
  return {
    storeName: settings?.storeName ?? tenant?.name ?? "Mi local",
    menuUrl: `${baseUrl()}/${tenant?.slug ?? ""}/menu`,
  };
}

export async function listCampaigns(tenantId: string, now: Date = new Date()): Promise<CampaignsListDTO> {
  const [rows, templates, segmentRows, context, all] = await Promise.all([
    prisma.marketingCampaign.findMany({ where: { tenantId }, include: INCLUDE, orderBy: { updatedAt: "desc" } }),
    listTemplates(tenantId),
    prisma.marketingSegment.findMany({ where: { tenantId }, orderBy: { name: "asc" } }),
    loadContext(tenantId),
    loadFacts(tenantId),
  ]);
  const t = now.getTime();
  const segments = segmentRows.map((s) => {
    const filter = parseStoredFilter(s.filter);
    return { id: s.id, name: s.name, matched: filter ? matchSegment(all, filter, t).length : null };
  });
  return {
    channels: { EMAIL: hasProvider("EMAIL"), WHATSAPP: hasProvider("WHATSAPP") },
    context,
    campaigns: rows.map(toDTO),
    templates,
    segments,
  };
}

// --- Altas, cambios y cancelación -------------------------------------------------------------------------

export async function createCampaign(
  tenantId: string,
  actor: string | null,
  input: CampaignInput
): Promise<CampaignResult> {
  const data = normalize(input);
  const refsError = await validateSegmentRefs(tenantId, data);
  if (refsError) return { ok: false, status: 400, error: refsError };
  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.marketingCampaign.create({
        data: { tenantId, ...data, status: "DRAFT", createdBy: actor, updatedBy: actor },
        include: INCLUDE,
      });
      await logMarketingAudit(
        { tenantId, actor, action: "campaign.create", entityType: "campaign", entityId: created.id, details: { name: created.name, goal: created.goal, channel: created.channel, status: "DRAFT" } },
        tx
      );
      return created;
    });
    return { ok: true, campaign: toDTO(row) };
  } catch (err) {
    if (isNameConflict(err)) return { ok: false, status: 409, error: NAME_TAKEN };
    throw err;
  }
}

export async function updateCampaign(
  tenantId: string,
  actor: string | null,
  campaignId: string,
  input: CampaignInput
): Promise<CampaignResult> {
  const before = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!before) return { ok: false, status: 404, error: "La campaña no existe." };
  if (!EDITABLE_STATUSES.includes(before.status)) {
    return { ok: false, status: 409, error: "Solo se pueden editar las campañas en borrador. Podés duplicarla para armar una nueva." };
  }
  const data = normalize(input);
  const refsError = await validateSegmentRefs(tenantId, data);
  if (refsError) return { ok: false, status: 400, error: refsError };
  try {
    const row = await prisma.$transaction(async (tx) => {
      // Siempre con tenantId y con el estado de borrador: si cambió en el medio, no se toca.
      const res = await tx.marketingCampaign.updateMany({
        where: { id: campaignId, tenantId, status: { in: EDITABLE_STATUSES } },
        data: { ...data, updatedBy: actor },
      });
      if (res.count === 0) return null;
      await logMarketingAudit(
        {
          tenantId, actor, action: "campaign.update", entityType: "campaign", entityId: campaignId,
          details: { before: { name: before.name, channel: before.channel }, after: { name: data.name, channel: data.channel } },
        },
        tx
      );
      return tx.marketingCampaign.findFirst({ where: { id: campaignId, tenantId }, include: INCLUDE });
    });
    if (!row) return { ok: false, status: 409, error: "La campaña ya no está en borrador, no se puede editar." };
    return { ok: true, campaign: toDTO(row) };
  } catch (err) {
    if (isNameConflict(err)) return { ok: false, status: 409, error: NAME_TAKEN };
    throw err;
  }
}

export async function cancelCampaign(
  tenantId: string,
  actor: string | null,
  campaignId: string,
  reason: string
): Promise<CampaignResult> {
  const before = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!before) return { ok: false, status: 404, error: "La campaña no existe." };
  if (!canTransition(before.status, "CANCELLED")) {
    return { ok: false, status: 409, error: "Esta campaña no se puede cancelar en su estado actual." };
  }
  const row = await prisma.$transaction(async (tx) => {
    const res = await tx.marketingCampaign.updateMany({
      where: { id: campaignId, tenantId, status: before.status },
      data: { status: "CANCELLED", cancelReason: reason, updatedBy: actor },
    });
    if (res.count === 0) return null;
    // Lo que todavía no salió no sale más. Lo ya enviado no se puede deshacer, pero los cupones de
    // una campaña cancelada dejan de valer en el checkout.
    await tx.marketingMessage.updateMany({
      where: { campaignId, tenantId, status: "QUEUED" },
      data: { status: "SKIPPED", skipReason: "campaign_cancelled", nextAttemptAt: null },
    });
    // Motivo y trazabilidad de cada cambio de estado.
    await logMarketingAudit(
      { tenantId, actor, action: "campaign.status", entityType: "campaign", entityId: campaignId, details: { from: before.status, to: "CANCELLED", reason } },
      tx
    );
    return tx.marketingCampaign.findFirst({ where: { id: campaignId, tenantId }, include: INCLUDE });
  });
  if (!row) return { ok: false, status: 409, error: "La campaña cambió de estado mientras la cancelabas. Actualizá la pantalla." };
  return { ok: true, campaign: toDTO(row) };
}

export async function duplicateCampaign(
  tenantId: string,
  actor: string | null,
  campaignId: string
): Promise<CampaignResult> {
  const source = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!source) return { ok: false, status: 404, error: "La campaña no existe." };
  const taken = new Set(
    (await prisma.marketingCampaign.findMany({ where: { tenantId }, select: { name: true } })).map((c) => c.name)
  );
  const base = source.name.slice(0, NAME_MAX - 10);
  let name = `${base} (copia)`;
  for (let n = 2; taken.has(name) && n < 100; n++) name = `${base} (copia ${n})`;
  // Una audiencia borrada deja la copia sin audiencia (se marca en la revisión).
  const result = await createCampaign(tenantId, actor, {
    name,
    goal: source.goal,
    channel: source.channel,
    segmentId: source.segmentId,
    excludeSegmentIds: source.excludeSegmentIds,
    subject: source.subject,
    body: source.body,
    offerType: source.offerType,
    offerValue: source.offerValue,
    offerMinPurchase: source.offerMinPurchase,
    offerValidDays: source.offerValidDays,
    budgetCap: source.budgetCap,
  });
  if (result.ok) {
    await logMarketingAudit({
      tenantId, actor, action: "campaign.duplicate", entityType: "campaign", entityId: result.campaign.id, details: { from: source.id, name },
    });
  }
  return result;
}

// --- Audiencia de una campaña -------------------------------------------------------------------------------

async function filterOf(tenantId: string, segmentId: string): Promise<SegmentFilter | null> {
  const row = await prisma.marketingSegment.findFirst({ where: { id: segmentId, tenantId } });
  return row ? parseStoredFilter(row.filter) : null;
}

// Clientes que ya recibieron otra campaña dentro de la ventana de frecuencia. Cuenta solo mensajes
// que el proveedor aceptó; la campaña indicada no cuenta contra sí misma.
export async function loadRecentlyContacted(
  tenantId: string,
  now: Date,
  excludeCampaignId: string | null
): Promise<Set<string>> {
  const rows = await prisma.marketingMessage.findMany({
    where: {
      tenantId,
      status: { in: ["SENT", "DELIVERED"] },
      sentAt: { gte: frequencyCutoff(now) },
      ...(excludeCampaignId ? { campaignId: { not: excludeCampaignId } } : {}),
    },
    select: { recipient: { select: { customerId: true } } },
  });
  return new Set(rows.map((r) => r.recipient.customerId));
}

export type ResolvedCampaignAudience =
  | { ok: true; all: CustomerFacts[]; composed: ComposedAudience; resolved: ResolvedAudience }
  | { ok: false; error: string };

// Quiénes cumplen la audiencia de la campaña (menos las excluidas) y cuáles de ellos pueden
// recibirla por su canal ahora mismo. Lo usan la revisión y la confirmación, así que ven lo mismo.
export async function resolveCampaignAudience(
  tenantId: string,
  campaign: Pick<CampaignDTO, "id" | "segmentId" | "excludeSegmentIds" | "channel">,
  now: Date
): Promise<ResolvedCampaignAudience> {
  if (!campaign.segmentId) return { ok: false, error: "Elegí la audiencia a la que querés llegar." };
  const [include, excludes, all, recent] = await Promise.all([
    filterOf(tenantId, campaign.segmentId),
    Promise.all(campaign.excludeSegmentIds.map((sid) => filterOf(tenantId, sid))),
    loadFacts(tenantId),
    loadRecentlyContacted(tenantId, now, campaign.id),
  ]);
  if (!include) {
    return { ok: false, error: "Los filtros de la audiencia elegida ya no se pueden leer. Elegí otra o corregila." };
  }
  if (excludes.some((f) => f === null)) {
    return { ok: false, error: "Alguna audiencia excluida ya no existe o no se puede leer. Quitala de las exclusiones." };
  }
  const composed = composeAudience(all, include, excludes as SegmentFilter[], now.getTime());
  return { ok: true, all, composed, resolved: resolveAudience(composed.matched, campaign.channel, recent) };
}

// --- Revisión final -------------------------------------------------------------------------------------------

// Lo que se ve en la pantalla de confirmación: destinatarios que podrían recibirla, exclusiones
// con su motivo, semáforos y presupuesto. Todo se calcula con los datos de este momento.
// `canSend` es true solo si hay un proveedor conectado para el canal y no queda nada por resolver.
export async function reviewCampaign(
  tenantId: string,
  campaignId: string,
  now: Date = new Date()
): Promise<CampaignReviewDTO | null> {
  const row = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId }, include: INCLUDE });
  if (!row) return null;
  const campaign = toDTO(row);

  const issues: Issue[] = validateContent(campaign);
  const error = (area: Issue["area"], message: string) => issues.push({ level: "error", area, message });
  const warn = (area: Issue["area"], message: string) => issues.push({ level: "warning", area, message });
  const info = (area: Issue["area"], message: string) => issues.push({ level: "info", area, message });

  // Canal: hay un proveedor registrado o no.
  const channelConnected = hasProvider(campaign.channel);
  const channelName = CONSENT_CHANNEL_LABELS[campaign.channel];
  if (!channelConnected) {
    error("channel", `${channelUnavailableText(campaign.channel)}: por ahora la campaña se puede preparar y revisar, pero no enviar.`);
  }

  // Audiencia
  let audience: CampaignReviewDTO["audience"] = null;
  const resolvedAudience = await resolveCampaignAudience(tenantId, campaign, now);
  if (!resolvedAudience.ok) {
    error("audience", resolvedAudience.error);
  } else {
    const { all, composed, resolved } = resolvedAudience;
    audience = {
      totalCustomers: all.length,
      matched: composed.matched.length,
      removedByExclusion: composed.removedByExclusion,
      eligible: resolved.eligible.length,
      reasons: resolved.reasons,
      sample: previewRows(composed.matched, campaign.channel, 20),
      limit: 20,
    };
    if (resolved.eligible.length === 0) {
      error(
        "audience",
        composed.matched.length === 0
          ? "Ningún cliente cumple los filtros de esta audiencia."
          : `Ningún cliente de esta audiencia puede recibir promociones por ${channelName.toLowerCase()}: nadie aceptó todavía o los que aceptaron quedaron afuera por otro motivo.`
      );
    } else if (resolved.eligible.length < composed.matched.length) {
      warn(
        "audience",
        `${composed.matched.length - resolved.eligible.length} de ${composed.matched.length} clientes de la audiencia quedan afuera (sin consentimiento, baja, contacto inválido o campaña reciente).`
      );
    }
    if (composed.removedByExclusion > 0) {
      info("audience", `${composed.removedByExclusion} clientes se sacaron por estar en las audiencias excluidas.`);
    }
  }

  // Presupuesto
  const eligible = audience?.eligible ?? 0;
  let couponsCovered: number | null = null;
  let worstCase: number | null = null;
  if (campaign.offerType === "FIXED" && campaign.offerValue && campaign.offerValue > 0) {
    worstCase = eligible * campaign.offerValue;
    if (campaign.budgetCap !== null) {
      couponsCovered = Math.floor(campaign.budgetCap / campaign.offerValue);
      if (eligible > couponsCovered) {
        warn(
          "budget",
          `El presupuesto alcanza para ${couponsCovered} descuentos y la audiencia tiene ${eligible} clientes que pueden recibirla. Cuando se agote, los mensajes que falten no se envían.`
        );
      }
    }
  } else if (campaign.offerType === "PERCENT") {
    info("budget", "Con un descuento en porcentaje el costo depende de cada pedido, así que no se puede estimar de antemano.");
  }

  info(
    "schedule",
    "Al confirmar elegís cuándo sale: ahora, o programado para un día (sale por la mañana, desde las 08:00). Hay un tope diario de envíos en todo Blend: si la campaña no entra en un día, sigue sola al siguiente."
  );

  const blocking = issues.find((i) => i.level === "error");
  const isDraft = campaign.status === "DRAFT";
  const canSend = channelConnected && isDraft && !blocking && eligible > 0;
  const sendBlockedReason = canSend
    ? ""
    : !isDraft
      ? "Esta campaña ya no es un borrador."
      : !channelConnected
        ? `${channelUnavailableText(campaign.channel)}, así que todavía no se pueden enviar campañas.`
        : (blocking?.message ?? "No hay destinatarios para enviar.");

  return {
    campaign,
    audience,
    budget: { cap: campaign.budgetCap, couponsCovered, worstCase },
    issues,
    channelConnected,
    canSend,
    sendBlockedReason,
  };
}
