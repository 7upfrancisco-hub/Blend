import { createHmac, timingSafeEqual } from "node:crypto";

// Verificación de la firma de los webhooks de Resend (que usa el formato Svix). Solo server.
//
// Cada aviso trae svix-id, svix-timestamp y svix-signature ("v1,<firma>", puede haber varias
// separadas por espacio). La firma es HMAC-SHA256 en base64 de "<id>.<timestamp>.<cuerpo>" con la
// clave del webhook (el texto "whsec_..." sin el prefijo, decodificado de base64). Un aviso sin
// firma válida, o demasiado viejo, no se acepta: sin esto cualquiera podría decir "este mensaje
// rebotó" o "este cliente marcó spam".

const TOLERANCE_SECONDS = 5 * 60;

export function verifySvixSignature(input: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  nowSeconds?: number;
}): boolean {
  const { secret, id, timestamp, signature, body } = input;
  if (!id || !timestamp || !signature) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();

  for (const part of signature.split(" ")) {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) continue;
    const given = Buffer.from(value, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}
