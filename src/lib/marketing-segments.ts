import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logMarketingAudit } from "@/lib/marketing-audit";
import type { ConsentChannel } from "@/lib/marketing-shared";
import {
  matchSegment,
  resolveAudience,
  exclusionReason,
  statsOf,
  type CustomerFacts,
} from "@/lib/marketing-segments-engine";
import {
  MAX_CONDITIONS,
  MAX_DAYS,
  MAX_IDS,
  PRESETS,
  type CatalogOptionsDTO,
  type PreviewDTO,
  type SegmentDTO,
  type SegmentFilter,
  type SegmentsListDTO,
} from "@/lib/marketing-segments-shared";

// Audiencias de Blend Marketing: lectura de datos reales, validación y guardado. Solo
// server. Toda consulta va acotada al `tenantId` de la sesión. El cálculo en sí vive en el
// motor puro (marketing-segments-engine.ts); las reglas de datos, en marketing-segments-shared.ts.

// --- Validación de lo que llega del navegador -----------------------------------------------

const IDS_MESSAGE = "Elegí al menos un producto o una categoría en el filtro.";
const NAME_MESSAGE = "Poné un nombre a la audiencia (hasta 60 letras).";
const GENERIC_MESSAGE = "Alguno de los filtros no es válido. Revisá los números y las opciones elegidas.";
const CUSTOM_MESSAGES = new Set([IDS_MESSAGE, NAME_MESSAGE]);

const days = z.number().int().min(1).max(MAX_DAYS);
const money = z.number().min(0).max(1_000_000_000);
const ids = z.array(z.string().min(1).max(60)).min(1, IDS_MESSAGE).max(MAX_IDS);

const conditionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("lastOrder"), when: z.enum(["olderThan", "withinLast"]), days }),
  z.strictObject({
    type: z.literal("ordersCount"),
    op: z.enum(["gte", "lte", "eq"]),
    value: z.number().int().min(0).max(100_000),
    days: days.optional(),
  }),
  z.strictObject({
    type: z.literal("totalSpent"),
    op: z.enum(["gte", "lte"]),
    value: money,
    days: days.optional(),
  }),
  z.strictObject({ type: z.literal("avgTicket"), op: z.enum(["gte", "lte"]), value: money }),
  z.strictObject({ type: z.literal("spendTop"), percent: z.number().int().min(1).max(50) }),
  z.strictObject({ type: z.literal("boughtProduct"), bought: z.boolean(), productIds: ids }),
  z.strictObject({ type: z.literal("boughtCategory"), bought: z.boolean(), categoryIds: ids }),
  z.strictObject({ type: z.literal("orderType"), orderType: z.enum(["PICKUP", "DELIVERY"]) }),
  z.strictObject({ type: z.literal("usedCoupon"), used: z.boolean() }),
]);

export const segmentFilterSchema = z.strictObject({
  match: z.enum(["all", "any"]),
  conditions: z.array(conditionSchema).max(MAX_CONDITIONS),
});

export const segmentInputSchema = z.strictObject({
  name: z.string().trim().min(1, NAME_MESSAGE).max(60, NAME_MESSAGE),
  description: z.string().trim().max(200, "La descripción es demasiado larga (máximo 200).").nullish(),
  filter: segmentFilterSchema,
});

export type SegmentInput = z.infer<typeof segmentInputSchema>;

// Mensaje en castellano para el primer problema de una validación.
export function validationMessage(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? "";
  return CUSTOM_MESSAGES.has(message) || message.startsWith("La descripción") ? message : GENERIC_MESSAGE;
}

// Lo guardado en la base, leído de nuevo con las mismas reglas. null = ya no se puede leer.
export function parseStoredFilter(value: unknown): SegmentFilter | null {
  const parsed = segmentFilterSchema.safeParse(value);
  return parsed.success ? (parsed.data as SegmentFilter) : null;
}

// Los productos y categorías del filtro tienen que ser de este local.
async function validateFilterRefs(tenantId: string, filter: SegmentFilter): Promise<string | null> {
  const productIds = new Set<string>();
  const categoryIds = new Set<string>();
  for (const c of filter.conditions) {
    if (c.type === "boughtProduct") c.productIds.forEach((id) => productIds.add(id));
    if (c.type === "boughtCategory") c.categoryIds.forEach((id) => categoryIds.add(id));
  }
  const [products, categories] = await Promise.all([
    productIds.size
      ? prisma.product.count({ where: { tenantId, id: { in: [...productIds] } } })
      : Promise.resolve(0),
    categoryIds.size
      ? prisma.category.count({ where: { tenantId, id: { in: [...categoryIds] } } })
      : Promise.resolve(0),
  ]);
  if (products !== productIds.size || categories !== categoryIds.size) {
    return "Alguno de los productos o categorías elegidos no existe en tu local.";
  }
  return null;
}

// --- Lectura de datos reales ------------------------------------------------------------------

// Todo lo que el motor necesita saber de los clientes del local, en una sola lectura.
export async function loadFacts(tenantId: string): Promise<CustomerFacts[]> {
  const [customers, orders, products, consents] = await Promise.all([
    prisma.customer.findMany({
      where: { tenantId },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    }),
    // Solo pedidos completados (entregados). Un pedido de otro local no puede aparecer: se
    // filtra por tenantId aunque el cliente también sea del local.
    prisma.order.findMany({
      where: { tenantId, status: "DELIVERED", customerId: { not: null } },
      select: {
        customerId: true,
        deliveredAt: true,
        createdAt: true,
        total: true,
        orderType: true,
        couponRedemption: { select: { id: true } },
        items: { select: { productId: true } },
      },
    }),
    prisma.product.findMany({ where: { tenantId }, select: { id: true, categoryId: true } }),
    prisma.marketingConsent.findMany({
      where: { tenantId },
      select: { customerId: true, channel: true, status: true },
    }),
  ]);

  const categoryOf = new Map(products.map((p) => [p.id, p.categoryId]));
  const byCustomer = new Map<string, CustomerFacts>();
  for (const c of customers) {
    byCustomer.set(c.id, { ...c, orders: [], consent: {} });
  }
  for (const o of orders) {
    const facts = o.customerId ? byCustomer.get(o.customerId) : undefined;
    if (!facts) continue;
    const productIds = [...new Set(o.items.map((i) => i.productId).filter((id): id is string => !!id))];
    const categoryIds = [
      ...new Set(productIds.map((id) => categoryOf.get(id)).filter((id): id is string => !!id)),
    ];
    facts.orders.push({
      // Los pedidos viejos no tienen fecha de entrega: se usa la de creación.
      at: (o.deliveredAt ?? o.createdAt).getTime(),
      total: o.total,
      orderType: o.orderType,
      productIds,
      categoryIds,
      usedCoupon: !!o.couponRedemption,
    });
  }
  for (const c of consents) {
    const facts = byCustomer.get(c.customerId);
    if (facts) facts.consent[c.channel] = c.status;
  }
  return [...byCustomer.values()];
}

// --- Vista previa -------------------------------------------------------------------------------

const PREVIEW_LIMIT = 50;

// Filas de ejemplo de una audiencia: sin teléfonos ni emails.
export function previewRows(
  matched: CustomerFacts[],
  channel: ConsentChannel | null,
  limit: number
): PreviewDTO["customers"] {
  // Los que compraron hace menos primero; los que nunca compraron, al final.
  const sorted = [...matched].sort(
    (a, b) => (statsOf(b.orders).lastAt ?? -1) - (statsOf(a.orders).lastAt ?? -1)
  );
  return sorted.slice(0, limit).map((c) => {
    const s = statsOf(c.orders);
    const reason = channel ? exclusionReason(c, channel) : null;
    return {
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      ordersCount: s.count,
      totalSpent: Math.round(s.spent),
      lastOrderAt: s.lastAt === null ? null : new Date(s.lastAt).toISOString(),
      eligible: channel ? reason === null : null,
      reason,
    };
  });
}

export function buildPreview(
  all: CustomerFacts[],
  filter: SegmentFilter,
  channel: ConsentChannel | null,
  now: number
): PreviewDTO {
  const matched = matchSegment(all, filter, now);
  const audience = channel ? resolveAudience(matched, channel) : null;
  return {
    totalCustomers: all.length,
    matched: matched.length,
    channel,
    eligible: audience ? audience.eligible.length : null,
    excluded: audience ? audience.reasons : {},
    customers: previewRows(matched, channel, PREVIEW_LIMIT),
    limit: PREVIEW_LIMIT,
  };
}

export async function previewSegment(
  tenantId: string,
  filter: SegmentFilter,
  channel: ConsentChannel | null,
  now: Date = new Date()
): Promise<PreviewDTO> {
  return buildPreview(await loadFacts(tenantId), filter, channel, now.getTime());
}

// --- Listado y guardado --------------------------------------------------------------------------

async function loadCatalog(tenantId: string): Promise<CatalogOptionsDTO> {
  const [products, categories] = await Promise.all([
    prisma.product.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 1000 }),
    prisma.category.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 200 }),
  ]);
  return { products, categories };
}

export async function listSegments(tenantId: string, now: Date = new Date()): Promise<SegmentsListDTO> {
  const [all, rows, catalog] = await Promise.all([
    loadFacts(tenantId),
    prisma.marketingSegment.findMany({ where: { tenantId }, orderBy: { updatedAt: "desc" } }),
    loadCatalog(tenantId),
  ]);
  const t = now.getTime();
  const segments: SegmentDTO[] = rows.map((r) => {
    const filter = parseStoredFilter(r.filter);
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      filter,
      matched: filter ? matchSegment(all, filter, t).length : null,
      updatedAt: r.updatedAt.toISOString(),
      updatedBy: r.updatedBy,
    };
  });
  const presets = PRESETS.map((p) => ({
    key: p.key,
    name: p.name,
    description: p.description,
    filter: p.filter,
    matched: matchSegment(all, p.filter, t).length,
  }));
  return { totalCustomers: all.length, segments, presets, catalog };
}

export type SegmentResult =
  | { ok: true; segment: SegmentDTO }
  | { ok: false; status: number; error: string };

const NAME_TAKEN = "Ya tenés una audiencia con ese nombre.";

function toDTO(row: {
  id: string;
  name: string;
  description: string | null;
  filter: Prisma.JsonValue;
  updatedAt: Date;
  updatedBy: string | null;
}): SegmentDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    filter: parseStoredFilter(row.filter),
    matched: null,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

function isNameConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function createSegment(
  tenantId: string,
  actor: string | null,
  input: SegmentInput
): Promise<SegmentResult> {
  const refsError = await validateFilterRefs(tenantId, input.filter as SegmentFilter);
  if (refsError) return { ok: false, status: 400, error: refsError };
  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.marketingSegment.create({
        data: {
          tenantId,
          name: input.name,
          description: input.description || null,
          filter: input.filter as Prisma.InputJsonValue,
          createdBy: actor,
          updatedBy: actor,
        },
      });
      await logMarketingAudit(
        {
          tenantId,
          actor,
          action: "segment.create",
          entityType: "segment",
          entityId: created.id,
          details: { name: created.name, filter: input.filter as Prisma.InputJsonValue },
        },
        tx
      );
      return created;
    });
    return { ok: true, segment: toDTO(row) };
  } catch (err) {
    if (isNameConflict(err)) return { ok: false, status: 409, error: NAME_TAKEN };
    throw err;
  }
}

export async function updateSegment(
  tenantId: string,
  actor: string | null,
  id: string,
  input: SegmentInput
): Promise<SegmentResult> {
  const before = await prisma.marketingSegment.findFirst({ where: { id, tenantId } });
  if (!before) return { ok: false, status: 404, error: "La audiencia no existe." };
  const refsError = await validateFilterRefs(tenantId, input.filter as SegmentFilter);
  if (refsError) return { ok: false, status: 400, error: refsError };
  try {
    const row = await prisma.$transaction(async (tx) => {
      // Siempre con tenantId: aunque el id sea de otro local, no se toca.
      const res = await tx.marketingSegment.updateMany({
        where: { id, tenantId },
        data: {
          name: input.name,
          description: input.description || null,
          filter: input.filter as Prisma.InputJsonValue,
          updatedBy: actor,
        },
      });
      if (res.count === 0) return null;
      await logMarketingAudit(
        {
          tenantId,
          actor,
          action: "segment.update",
          entityType: "segment",
          entityId: id,
          details: {
            before: { name: before.name, filter: before.filter as Prisma.InputJsonValue },
            after: { name: input.name, filter: input.filter as Prisma.InputJsonValue },
          },
        },
        tx
      );
      return tx.marketingSegment.findFirst({ where: { id, tenantId } });
    });
    if (!row) return { ok: false, status: 404, error: "La audiencia no existe." };
    return { ok: true, segment: toDTO(row) };
  } catch (err) {
    if (isNameConflict(err)) return { ok: false, status: 409, error: NAME_TAKEN };
    throw err;
  }
}

export async function deleteSegment(
  tenantId: string,
  actor: string | null,
  id: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const before = await prisma.marketingSegment.findFirst({ where: { id, tenantId } });
  if (!before) return { ok: false, status: 404, error: "La audiencia no existe." };
  // Una audiencia que usa una campaña (elegida o excluida) no se borra: la campaña quedaría
  // sin audiencia. Las campañas canceladas ya no cuentan.
  const inUse = await prisma.marketingCampaign.count({
    where: {
      tenantId,
      status: { not: "CANCELLED" },
      OR: [{ segmentId: id }, { excludeSegmentIds: { has: id } }],
    },
  });
  if (inUse > 0) {
    return {
      ok: false,
      status: 409,
      error: `No se puede eliminar: ${inUse === 1 ? "la usa una campaña" : `la usan ${inUse} campañas`}. Cancelá ${inUse === 1 ? "esa campaña" : "esas campañas"} primero.`,
    };
  }
  await prisma.$transaction(async (tx) => {
    await tx.marketingSegment.deleteMany({ where: { id, tenantId } });
    await logMarketingAudit(
      {
        tenantId,
        actor,
        action: "segment.delete",
        entityType: "segment",
        entityId: id,
        details: { name: before.name, filter: before.filter as Prisma.InputJsonValue },
      },
      tx
    );
  });
  return { ok: true };
}

export async function duplicateSegment(
  tenantId: string,
  actor: string | null,
  id: string
): Promise<SegmentResult> {
  const source = await prisma.marketingSegment.findFirst({ where: { id, tenantId } });
  if (!source) return { ok: false, status: 404, error: "La audiencia no existe." };
  const filter = parseStoredFilter(source.filter);
  if (!filter) {
    return { ok: false, status: 409, error: "Los filtros de esta audiencia ya no se pueden leer; no se puede duplicar." };
  }
  const taken = new Set(
    (await prisma.marketingSegment.findMany({ where: { tenantId }, select: { name: true } })).map((s) => s.name)
  );
  const base = source.name.slice(0, 50);
  let name = `${base} (copia)`;
  for (let n = 2; taken.has(name) && n < 100; n++) name = `${base} (copia ${n})`;
  const result = await createSegment(tenantId, actor, {
    name,
    description: source.description,
    filter,
  });
  if (result.ok) {
    await logMarketingAudit({
      tenantId,
      actor,
      action: "segment.duplicate",
      entityType: "segment",
      entityId: result.segment.id,
      details: { from: source.id, name },
    });
  }
  return result;
}
