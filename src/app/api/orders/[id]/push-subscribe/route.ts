import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit, rlKey, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Público (sin auth, mismo modelo de confianza que GET /api/orders/[id]: el
// id del pedido es un cuid no adivinable, hace de token). Guarda la
// suscripción push del navegador del cliente que está viendo /pedido/[id],
// para poder avisarle cuando cambie de estado — ver src/lib/push.ts.

// Cuando el pedido cambia de estado, el servidor le hace un POST al `endpoint`
// guardado. Si se aceptara cualquier URL, un tercero podría hacer que el
// servidor le pegue a lo que quiera (SSRF). Los navegadores solo usan estos
// servicios de push, así que se aceptan únicamente sus dominios, por https.
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com", // Chrome, Edge, Opera, Android
  "push.services.mozilla.com", // Firefox
  "push.apple.com", // Safari / iPhone
  "notify.windows.com", // Edge (WNS)
];

function isAllowedPushEndpoint(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
  } catch {
    return false;
  }
}

const endpointSchema = z
  .string()
  .trim()
  .max(1000, "Suscripción inválida.")
  .url()
  .refine(isAllowedPushEndpoint, "Servicio de notificaciones no permitido.");

const subscribeSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({
    p256dh: z.string().trim().min(1).max(200),
    auth: z.string().trim().min(1).max(100),
  }),
});

// Un cliente real tiene a lo sumo unos pocos dispositivos mirando el mismo pedido.
const MAX_SUBSCRIPTIONS_PER_ORDER = 5;
const SUBSCRIBE_PER_IP = 20;
const SUBSCRIBE_WINDOW_SECONDS = 10 * 60;

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const limit = await rateLimit(
    rlKey("push-subscribe", clientIp(request)),
    SUBSCRIBE_PER_IP,
    SUBSCRIBE_WINDOW_SECONDS
  );
  if (!limit.ok) {
    return tooManyRequests("Demasiados intentos.", limit.retryAfterSeconds);
  }

  const parsed = subscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  const order = await prisma.order.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!order) {
    return NextResponse.json({ error: "Pedido no encontrado." }, { status: 404 });
  }

  const { endpoint, keys } = parsed.data;

  // Tope por pedido (la re-suscripción del mismo navegador no cuenta de más).
  const [existing, count] = await Promise.all([
    prisma.pushSubscription.findUnique({ where: { endpoint }, select: { orderId: true } }),
    prisma.pushSubscription.count({ where: { orderId: order.id } }),
  ]);
  if (existing?.orderId !== order.id && count >= MAX_SUBSCRIPTIONS_PER_ORDER) {
    return NextResponse.json(
      { error: "Este pedido ya tiene demasiados dispositivos con notificaciones." },
      { status: 400 }
    );
  }

  // `endpoint` es único globalmente (identifica navegador+sitio ante el
  // servicio push): si el mismo browser ya se había suscrito antes a otro
  // pedido (o se re-suscribe al mismo), esto pisa esa fila en vez de
  // duplicarla o chocar contra el unique.
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { orderId: order.id, endpoint, p256dh: keys.p256dh, auth: keys.auth },
    update: { orderId: order.id, p256dh: keys.p256dh, auth: keys.auth },
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}

// El cliente puede desactivar las notificaciones desde el mismo botón. Solo
// borra la suscripción de ESTE pedido (el id de la URL), no la de otro.
const unsubscribeSchema = z.object({ endpoint: z.string().trim().max(1000) });

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const parsed = unsubscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  await prisma.pushSubscription.deleteMany({
    where: { endpoint: parsed.data.endpoint, orderId: params.id },
  });
  return NextResponse.json({ ok: true });
}
