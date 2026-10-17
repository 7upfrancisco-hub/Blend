import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import {
  CHECKOUT_CONSENT_VERSION,
  type ConsentChannel,
  type ConsentSource,
  type ConsentStatus,
  type CustomerConsentDTO,
} from "@/lib/marketing-shared";

// Consentimiento de los clientes para recibir promociones (Blend Marketing). Solo
// server.
//
// Reglas:
//  - El consentimiento es por cliente y por canal. Sin fila = sin consentimiento.
//  - El estado actual vive en MarketingConsent; cada cambio queda además en
//    MarketingConsentEvent (libro que nunca se edita) con origen, prueba y autor.
//  - Pasar al mismo estado en que ya está no hace nada (idempotente): repetir la casilla
//    en cada pedido no llena el libro de eventos.
//  - Todo va acotado al local: un cliente de otro local nunca se toca.
//  - La casilla de la carta solo ACEPTA. Dejarla sin tildar no revoca nada; la baja es una
//    decisión aparte. Si alguien dio la baja y después tilda la casilla, es un
//    consentimiento nuevo y explícito.

export type ConsentResult =
  | { ok: true; changed: boolean }
  | { ok: false; status: number; error: string };

export interface SetConsentInput {
  tenantId: string;
  customerId: string;
  channel: ConsentChannel;
  status: ConsentStatus;
  source: ConsentSource;
  evidence: string | null;
  // Usuario del panel que lo registró; null si lo hizo el propio cliente.
  actor: string | null;
}

export async function setConsent(input: SetConsentInput): Promise<ConsentResult> {
  const { tenantId, customerId, channel, status, source, evidence, actor } = input;

  return prisma.$transaction(async (tx): Promise<ConsentResult> => {
    // El cliente tiene que ser de este local.
    const customer = await tx.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { id: true, email: true },
    });
    if (!customer) return { ok: false, status: 404, error: "El cliente no existe." };

    // Promociones por email solo a quien tiene un email cargado.
    if (status === "GRANTED" && channel === "EMAIL" && !customer.email?.trim()) {
      return {
        ok: false,
        status: 400,
        error: "El cliente no tiene un email cargado, así que no se puede registrar el consentimiento por email.",
      };
    }

    const current = await tx.marketingConsent.findUnique({
      where: { customerId_channel: { customerId, channel } },
      select: { status: true },
    });
    if (current?.status === status) return { ok: true, changed: false };

    await tx.marketingConsent.upsert({
      where: { customerId_channel: { customerId, channel } },
      create: { tenantId, customerId, channel, status, source, evidence },
      update: { status, source, evidence, changedAt: new Date() },
    });
    await tx.marketingConsentEvent.create({
      data: { tenantId, customerId, channel, status, source, evidence, actor },
    });
    return { ok: true, changed: true };
  });
}

// Casilla de la carta: registra que el cliente aceptó recibir promociones por email. Solo si
// el local tiene Blend Marketing activa. Nunca debe hacer fallar un pedido que ya se creó:
// cualquier error se registra y se ignora.
export async function recordCheckoutOptIn(opts: {
  tenantId: string;
  customerId: string;
  orderId: string;
}): Promise<void> {
  try {
    if (!(await isIntegrationActive(opts.tenantId, "marketing"))) return;
    const result = await setConsent({
      tenantId: opts.tenantId,
      customerId: opts.customerId,
      channel: "EMAIL",
      status: "GRANTED",
      source: "CHECKOUT",
      evidence: `pedido ${opts.orderId} · texto ${CHECKOUT_CONSENT_VERSION}`,
      actor: null,
    });
    if (!result.ok) console.error("Marketing: no se registró la casilla de promociones:", result.error);
  } catch (err) {
    console.error("Marketing: no se registró la casilla de promociones:", err);
  }
}

const EVENTS_SHOWN = 10;

// Estado y últimos cambios de consentimiento de un cliente. null si no es de este local.
export async function getCustomerConsent(
  tenantId: string,
  customerId: string
): Promise<CustomerConsentDTO | null> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { id: true },
  });
  if (!customer) return null;

  const [consents, events] = await Promise.all([
    prisma.marketingConsent.findMany({ where: { tenantId, customerId }, orderBy: { channel: "asc" } }),
    prisma.marketingConsentEvent.findMany({
      where: { tenantId, customerId },
      orderBy: { createdAt: "desc" },
      take: EVENTS_SHOWN,
    }),
  ]);

  return {
    consents: consents.map((c) => ({
      channel: c.channel,
      status: c.status,
      source: c.source,
      evidence: c.evidence,
      changedAt: c.changedAt.toISOString(),
    })),
    events: events.map((e) => ({
      id: e.id,
      channel: e.channel,
      status: e.status,
      source: e.source,
      evidence: e.evidence,
      actor: e.actor,
      changedAt: e.createdAt.toISOString(),
    })),
  };
}

// Cuántos clientes aceptaron o pidieron la baja por email (para el Resumen).
export async function emailConsentCounts(
  tenantId: string
): Promise<{ emailGranted: number; emailRevoked: number }> {
  const rows = await prisma.marketingConsent.groupBy({
    by: ["status"],
    where: { tenantId, channel: "EMAIL" },
    _count: { _all: true },
  });
  const count = (s: ConsentStatus) => rows.find((r) => r.status === s)?._count._all ?? 0;
  return { emailGranted: count("GRANTED"), emailRevoked: count("REVOKED") };
}
