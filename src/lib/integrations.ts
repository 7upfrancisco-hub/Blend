import type { Integration, TenantIntegration } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addMonths, ensureInvoices, normalizeBillingStart, periodBounds, periodOf } from "@/lib/billing";
import {
  INTEGRATION_DEFAULTS,
  INTEGRATION_KEYS,
  isIntegrationKey,
  type CatalogItemDTO,
  type IntegrationKey,
  type IntegrationRequestDTO,
  type MyIntegrationsDTO,
  type TenantIntegrationDTO,
} from "@/lib/integrations-shared";

// Integraciones pagas (Fase 34). Solo server.
//
// Ciclo: el local la pide (REQUESTED) → Blend la confirma (ACTIVE) → se le suma
// una línea a la factura de cada mes en que estuvo activa, a partir del mes en
// que arranca el cobro (`billingStartsAt`; antes es prueba gratuita). Si la dan
// de baja (INACTIVE) a mitad de mes, ese mes se cobra entero (ver
// `integrationLinesFor` en billing.ts). Los datos de la función se conservan.

export type IntegrationResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

// --- Catálogo ----------------------------------------------------------------

// Crea las filas del catálogo que falten (con el nombre, la descripción y la
// visibilidad de origen y precio 0, que el super-admin completa). Idempotente.
export async function ensureCatalog(): Promise<void> {
  await prisma.integration.createMany({
    data: INTEGRATION_KEYS.map((key) => ({
      key,
      name: INTEGRATION_DEFAULTS[key].name,
      description: INTEGRATION_DEFAULTS[key].description,
      visible: INTEGRATION_DEFAULTS[key].visible,
    })),
    skipDuplicates: true,
  });
}

function toCatalogItem(row: Integration): CatalogItemDTO {
  return {
    key: row.key as IntegrationKey,
    name: row.name,
    description: row.description,
    price: row.price,
    visible: row.visible,
  };
}

// Solo las integraciones que el código conoce (una fila huérfana no se muestra).
async function catalogRows(): Promise<Integration[]> {
  await ensureCatalog();
  const rows = await prisma.integration.findMany({ orderBy: { createdAt: "asc" } });
  return rows.filter((r) => isIntegrationKey(r.key));
}

export async function getCatalog(): Promise<CatalogItemDTO[]> {
  return (await catalogRows()).map(toCatalogItem);
}

export async function updateCatalogItem(
  key: IntegrationKey,
  data: { name: string; description: string; price: number; visible: boolean }
): Promise<CatalogItemDTO> {
  await ensureCatalog();
  const row = await prisma.integration.update({ where: { key }, data });
  return toCatalogItem(row);
}

// --- Consulta para el resto del sistema ---------------------------------------

// ¿La tiene activa este local? Incluye la prueba gratuita: funciona aunque
// todavía no se cobre. Es lo que tienen que mirar las funciones de cada
// integración (por ejemplo la carta o el checkout) antes de ofrecerse.
export async function isIntegrationActive(
  tenantId: string,
  key: IntegrationKey
): Promise<boolean> {
  const row = await prisma.tenantIntegration.findUnique({
    where: { tenantId_integrationKey: { tenantId, integrationKey: key } },
    select: { status: true },
  });
  return row?.status === "ACTIVE";
}

// --- Vistas -------------------------------------------------------------------

function effectivePrice(catalog: Integration, row: TenantIntegration | undefined): number {
  return row?.priceOverride ?? catalog.price;
}

// Todo el catálogo con el estado de este local (para el super-admin: incluye
// las ocultas).
export async function listForTenant(tenantId: string): Promise<TenantIntegrationDTO[]> {
  const [catalog, rows] = await Promise.all([
    catalogRows(),
    prisma.tenantIntegration.findMany({ where: { tenantId } }),
  ]);
  const byKey = new Map(rows.map((r) => [r.integrationKey, r]));
  return catalog.map((c) => {
    const row = byKey.get(c.key);
    return {
      ...toCatalogItem(c),
      status: row?.status ?? "NONE",
      requestedAt: row?.requestedAt?.toISOString() ?? null,
      activeFrom: row?.activeFrom?.toISOString() ?? null,
      activeUntil: row?.activeUntil?.toISOString() ?? null,
      billingStartsAt: row?.billingStartsAt?.toISOString() ?? null,
      priceOverride: row?.priceOverride ?? null,
      price: effectivePrice(c, row),
      catalogPrice: c.price,
    };
  });
}

// Lo que ve el propio local: las del catálogo visibles, más las que ya tiene
// activas o pedidas aunque Blend las haya ocultado después.
export async function listForLocal(tenantId: string): Promise<MyIntegrationsDTO> {
  const [catalog, rows, tenant] = await Promise.all([
    catalogRows(),
    prisma.tenantIntegration.findMany({ where: { tenantId } }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { billingStartsAt: true } }),
  ]);
  const byKey = new Map(rows.map((r) => [r.integrationKey, r]));
  const now = new Date();
  const items = catalog
    .filter((c) => {
      const status = byKey.get(c.key)?.status;
      return c.visible || status === "ACTIVE" || status === "REQUESTED";
    })
    .map((c) => {
      const row = byKey.get(c.key);
      const active = row?.status === "ACTIVE";
      return {
        key: c.key as IntegrationKey,
        name: c.name,
        description: c.description,
        price: effectivePrice(c, row),
        status: row?.status ?? ("NONE" as const),
        requestedAt: row?.requestedAt?.toISOString() ?? null,
        activeFrom: row?.activeFrom?.toISOString() ?? null,
        billingStartsAt: active ? (row?.billingStartsAt?.toISOString() ?? null) : null,
        inTrial: active && !!row?.billingStartsAt && row.billingStartsAt > now,
      };
    });
  return { billingActive: !!tenant?.billingStartsAt, items };
}

// Solicitudes que esperan la confirmación de Blend.
export async function listPendingRequests(): Promise<IntegrationRequestDTO[]> {
  const rows = await prisma.tenantIntegration.findMany({
    where: { status: "REQUESTED" },
    orderBy: { requestedAt: "asc" },
    include: {
      tenant: { select: { name: true, slug: true } },
      integration: { select: { name: true } },
    },
  });
  return rows
    .filter((r) => isIntegrationKey(r.integrationKey))
    .map((r) => ({
      tenantId: r.tenantId,
      tenantName: r.tenant.name,
      tenantSlug: r.tenant.slug,
      key: r.integrationKey as IntegrationKey,
      name: r.integration.name,
      requestedAt: r.requestedAt?.toISOString() ?? null,
    }));
}

// --- Cambios de estado --------------------------------------------------------

// El local pide una integración. No funciona ni se cobra hasta que Blend la
// confirme.
export async function requestIntegration(
  tenantId: string,
  key: IntegrationKey
): Promise<IntegrationResult> {
  await ensureCatalog();
  const catalog = await prisma.integration.findUnique({ where: { key } });
  if (!catalog) return fail(404, "Esa integración no existe.");

  const existing = await prisma.tenantIntegration.findUnique({
    where: { tenantId_integrationKey: { tenantId, integrationKey: key } },
  });
  if (existing?.status === "ACTIVE") return fail(409, "Esa integración ya está activa.");
  if (existing?.status === "REQUESTED") {
    return fail(409, "Ya pediste esa integración. Blend la tiene que confirmar.");
  }
  if (!catalog.visible) return fail(404, "Esa integración no está disponible.");

  await prisma.tenantIntegration.upsert({
    where: { tenantId_integrationKey: { tenantId, integrationKey: key } },
    create: { tenantId, integrationKey: key, status: "REQUESTED", requestedAt: new Date() },
    update: { status: "REQUESTED", requestedAt: new Date() },
  });
  return { ok: true, data: undefined };
}

// Primer día del mes siguiente (00:00 de Argentina): lo que se cobra por
// defecto en una primera activación — el mes en que arranca no se cobra.
function nextMonthStart(now: Date): Date {
  return periodBounds(addMonths(periodOf(now), 1)).start;
}

export interface ActivateOptions {
  // undefined = dejar la que tenga (o, si es la primera vez, el mes siguiente);
  // null = no se cobra nunca; fecha = primer mes que se cobra (se lleva al día 1).
  billingStartsAt?: Date | null;
  // undefined = dejar el que tenga; null = usar el precio del catálogo.
  priceOverride?: number | null;
}

// Blend confirma (o edita) una integración activa en un local. Si ya estaba
// activa solo se cambian las condiciones de cobro.
export async function activateIntegration(
  tenantId: string,
  key: IntegrationKey,
  opts: ActivateOptions
): Promise<IntegrationResult> {
  await ensureCatalog();
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) return fail(404, "El local no existe.");

  // Antes de cambiar el estado se emiten las facturas de los meses ya cerrados:
  // así reflejan lo que estaba vigente en ese momento y no lo que quede después.
  await ensureInvoices(tenantId);

  const where = { tenantId_integrationKey: { tenantId, integrationKey: key } };
  const existing = await prisma.tenantIntegration.findUnique({ where });
  const now = new Date();

  const billingStartsAt =
    opts.billingStartsAt === undefined
      ? (existing?.billingStartsAt ?? nextMonthStart(now))
      : opts.billingStartsAt === null
        ? null
        : normalizeBillingStart(opts.billingStartsAt);
  const priceOverride =
    opts.priceOverride === undefined ? (existing?.priceOverride ?? null) : opts.priceOverride;
  const wasActive = existing?.status === "ACTIVE";

  await prisma.tenantIntegration.upsert({
    where,
    create: {
      tenantId,
      integrationKey: key,
      status: "ACTIVE",
      activeFrom: now,
      billingStartsAt,
      priceOverride,
    },
    update: {
      status: "ACTIVE",
      ...(wasActive ? {} : { activeFrom: now, activeUntil: null }),
      billingStartsAt,
      priceOverride,
    },
  });
  return { ok: true, data: undefined };
}

// Baja de una integración (la hace el local o Blend). Si estaba activa, el mes
// en curso se cobra entero. Si solo estaba pedida, es un rechazo y nunca se cobra.
export async function deactivateIntegration(
  tenantId: string,
  key: IntegrationKey
): Promise<IntegrationResult<{ wasActive: boolean }>> {
  const where = { tenantId_integrationKey: { tenantId, integrationKey: key } };
  const existing = await prisma.tenantIntegration.findUnique({ where });
  if (!existing || existing.status === "INACTIVE") {
    return fail(409, "Esa integración no está activa ni pedida.");
  }

  await ensureInvoices(tenantId);

  const wasActive = existing.status === "ACTIVE";
  await prisma.tenantIntegration.update({
    where,
    data: { status: "INACTIVE", ...(wasActive ? { activeUntil: new Date() } : {}) },
  });
  return { ok: true, data: { wasActive } };
}
