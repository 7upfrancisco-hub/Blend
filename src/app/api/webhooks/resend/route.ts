import { NextResponse } from "next/server";
import { applyProviderEvent } from "@/lib/marketing-dispatch";
import { verifySvixSignature } from "@/lib/svix-verify";

export const dynamic = "force-dynamic";

// Avisos de Resend sobre los mails de campañas: entregado, rebotó, marcado como spam. Es PÚBLICA
// (la llama Resend, sin sesión) y por eso solo acepta avisos con firma válida: si falta
// RESEND_WEBHOOK_SECRET responde 503 y no procesa nada.
//
// Se configura en Resend → Webhooks, con la URL <dominio>/api/webhooks/resend y los eventos
// email.delivered, email.bounced y email.complained.
const EVENTS = {
  "email.delivered": "DELIVERED",
  "email.bounced": "FAILED",
  "email.complained": "COMPLAINED",
} as const;

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook sin configurar." }, { status: 503 });

  // La firma se calcula sobre el cuerpo EXACTO: se lee como texto antes de interpretarlo.
  const raw = await request.text();
  const valid = verifySvixSignature({
    secret,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
    body: raw,
  });
  if (!valid) return NextResponse.json({ error: "Firma inválida." }, { status: 401 });

  let payload: { type?: string; data?: { email_id?: string } };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido." }, { status: 400 });
  }

  // Los eventos que no usamos (abierto, clic, demorado...) se aceptan y se ignoran, para que Resend no reintente.
  const event = payload.type && payload.type in EVENTS ? EVENTS[payload.type as keyof typeof EVENTS] : null;
  const providerId = payload.data?.email_id;
  if (!event || !providerId) return NextResponse.json({ ok: true, ignored: true });

  const result = await applyProviderEvent({
    providerId,
    event,
    errorCode: event === "FAILED" ? "bounced" : undefined,
  });
  return NextResponse.json({ ok: true, ...result });
}
