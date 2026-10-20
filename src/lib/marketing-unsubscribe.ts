import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { baseUrl } from "@/lib/base-url";
import { setConsent } from "@/lib/marketing-consent";

// Baja de promociones desde el enlace de un mail de campaña. Solo server.
//
// Cada mensaje lleva un enlace propio: /baja/<id del mensaje>.<firma>. La firma (HMAC con
// AUTH_SECRET) impide armar enlaces a mano para dar de baja a otro cliente; el enlace identifica
// el mensaje, y de ahí salen el cliente, el canal y el local. Dar la baja es idempotente y queda en
// el libro de consentimientos con su origen. Un cliente de otro local nunca se toca: el cliente
// sale del propio mensaje, no de nada que mande quien abre el enlace.

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("Falta AUTH_SECRET en las variables de entorno.");
  return s;
}

function sign(messageId: string): string {
  return createHmac("sha256", secret()).update(`unsub:${messageId}`).digest("base64url");
}

export function signUnsubscribeToken(messageId: string): string {
  return `${messageId}.${sign(messageId)}`;
}

// Devuelve el id del mensaje si la firma es válida; si no, null.
export function verifyUnsubscribeToken(token: string): string | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const messageId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(messageId));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return messageId;
}

export function unsubscribeUrl(messageId: string): string {
  return `${baseUrl()}/baja/${signUnsubscribeToken(messageId)}`;
}

// Para el botón «Darse de baja» del propio programa de correo: acepta el POST directo, sin pantalla.
export function unsubscribePostUrl(messageId: string): string {
  return `${baseUrl()}/api/baja/${signUnsubscribeToken(messageId)}`;
}

export interface UnsubscribeInfo {
  storeName: string;
  alreadyOut: boolean;
}

// A quién corresponde el enlace (para mostrarlo en la pantalla de confirmación). null = enlace inválido.
export async function describeUnsubscribe(token: string): Promise<UnsubscribeInfo | null> {
  const messageId = verifyUnsubscribeToken(token);
  if (!messageId) return null;
  const message = await prisma.marketingMessage.findUnique({
    where: { id: messageId },
    include: { recipient: { select: { customerId: true, tenantId: true } } },
  });
  if (!message) return null;
  const [settings, tenant, consent] = await Promise.all([
    prisma.settings.findUnique({ where: { tenantId: message.tenantId }, select: { storeName: true } }),
    prisma.tenant.findUnique({ where: { id: message.tenantId }, select: { name: true } }),
    prisma.marketingConsent.findUnique({
      where: { customerId_channel: { customerId: message.recipient.customerId, channel: message.channel } },
      select: { status: true },
    }),
  ]);
  return {
    storeName: settings?.storeName ?? tenant?.name ?? "este local",
    alreadyOut: consent?.status === "REVOKED",
  };
}

export type UnsubscribeResult = { ok: true; storeName: string; changed: boolean } | { ok: false; status: number; error: string };

// Da de baja al cliente del mensaje. Repetirlo no hace nada.
export async function processUnsubscribe(token: string): Promise<UnsubscribeResult> {
  const messageId = verifyUnsubscribeToken(token);
  if (!messageId) return { ok: false, status: 400, error: "Este enlace no es válido." };

  const message = await prisma.marketingMessage.findUnique({
    where: { id: messageId },
    include: { recipient: { select: { customerId: true } }, campaign: { select: { name: true } } },
  });
  if (!message) return { ok: false, status: 404, error: "Este enlace ya no existe." };

  const result = await setConsent({
    tenantId: message.tenantId,
    customerId: message.recipient.customerId,
    channel: message.channel,
    status: "REVOKED",
    source: "UNSUBSCRIBE",
    evidence: `Baja desde el enlace del mail de la campaña "${message.campaign.name}"`,
    actor: null,
  });
  if (!result.ok) return { ok: false, status: result.status, error: result.error };

  const info = await describeUnsubscribe(token);
  return { ok: true, storeName: info?.storeName ?? "este local", changed: result.changed };
}
