import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Límite de intentos. Server-only.
//
// Los contadores viven en la base (tabla RateLimit), no en memoria: Vercel
// reparte el tráfico en varias instancias y las reinicia, y un contador en
// memoria se esquiva solo. Cada clave es un hash — nunca se guarda el usuario,
// el teléfono ni la IP en claro.
//
// Regla de oro: un límite jamás debe tumbar al local. Si la base falla, todas
// las funciones dejan pasar (fail-open) en vez de bloquear.

// IP del cliente. En Vercel el borde pisa x-forwarded-for con la IP real, así
// que el cliente no puede falsearla mandando ese header.
export function clientIp(request: Request): string {
  const h = request.headers;
  const raw =
    h.get("x-vercel-forwarded-for") ?? h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "";
  return raw.split(",")[0].trim() || "unknown";
}

export function rlKey(scope: string, ...parts: string[]): string {
  const hash = crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32);
  return `${scope}:${hash}`;
}

export interface LimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

const ALLOWED: LimitResult = { ok: true, retryAfterSeconds: 0 };

// Suma 1 al contador de la clave (reiniciándolo si la ventana ya venció) y
// devuelve el valor nuevo. Un solo statement atómico: dos requests simultáneos
// no pisan la cuenta.
async function bump(
  key: string,
  windowSeconds: number
): Promise<{ count: number; resetAt: Date }> {
  const rows = await prisma.$queryRaw<{ count: number; resetAt: Date }[]>`
    INSERT INTO "RateLimit" ("key", "count", "resetAt")
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSeconds}::double precision))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."resetAt" <= now() THEN 1 ELSE "RateLimit"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimit"."resetAt" <= now() THEN EXCLUDED."resetAt" ELSE "RateLimit"."resetAt" END
    RETURNING "count", "resetAt"`;

  // Limpieza ocasional de contadores viejos (no hace falta un cron).
  if (Math.random() < 0.02) {
    prisma.rateLimit
      .deleteMany({ where: { resetAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
      .catch(() => {});
  }
  return rows[0];
}

function secondsUntil(date: Date): number {
  return Math.max(1, Math.ceil((date.getTime() - Date.now()) / 1000));
}

// Cuenta este intento y dice si todavía entra dentro del límite.
export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<LimitResult> {
  try {
    const { count, resetAt } = await bump(key, windowSeconds);
    if (count > limit) return { ok: false, retryAfterSeconds: secondsUntil(resetAt) };
    return ALLOWED;
  } catch (err) {
    console.error("rate-limit: falló, se deja pasar:", err);
    return ALLOWED;
  }
}

// Para el login: se mira ANTES de validar la contraseña (sin sumar) y se suma
// solo cuando el intento falla.
export async function isBlocked(key: string, limit: number): Promise<LimitResult> {
  try {
    const row = await prisma.rateLimit.findUnique({ where: { key } });
    if (row && row.resetAt.getTime() > Date.now() && row.count >= limit) {
      return { ok: false, retryAfterSeconds: secondsUntil(row.resetAt) };
    }
    return ALLOWED;
  } catch (err) {
    console.error("rate-limit: falló, se deja pasar:", err);
    return ALLOWED;
  }
}

export async function recordFailure(key: string, windowSeconds: number): Promise<void> {
  try {
    await bump(key, windowSeconds);
  } catch (err) {
    console.error("rate-limit: no se pudo registrar el intento:", err);
  }
}

export async function clearLimit(key: string): Promise<void> {
  try {
    await prisma.rateLimit.deleteMany({ where: { key } });
  } catch {
    /* no es grave: el contador vence solo */
  }
}

export function tooManyRequests(message: string, retryAfterSeconds: number): NextResponse {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  const wait = minutes <= 1 ? "un minuto" : `${minutes} minutos`;
  return NextResponse.json(
    { error: `${message} Probá de nuevo en ${wait}.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}

// --- En memoria: solo para /api/geocode -------------------------------------
// Ahí el volumen es alto (una consulta por tecla del autocompletar) y el costo
// de que alguien esquive el límite es bajo, así que no vale una escritura en
// la base por consulta. Es por instancia: sirve de freno, no de garantía.
const memory = new Map<string, { count: number; resetAt: number }>();

export function memoryRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (memory.size > 5000) {
    for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
  }
  const entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    memory.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
