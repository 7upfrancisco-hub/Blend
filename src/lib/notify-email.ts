import { prisma } from "@/lib/prisma";

// Aviso por mail a Blend cuando un local le escribe por el asistente. Server-only.
//
// Se manda con Resend (API REST, sin dependencias). Necesita en el entorno:
//   RESEND_API_KEY  — clave de Resend.
//   NOTIFY_EMAIL    — a dónde llega el aviso (el mail de Blend).
//   RESEND_FROM     — opcional; sin dominio propio sirve "Blend <onboarding@resend.dev>"
//                     (con ese remitente Resend solo entrega al mail dueño de la cuenta).
// Si falta alguna, no hace nada. Nunca debe hacer fallar el mensaje del local.

const RESEND_URL = "https://api.resend.com/emails";
// Si ya hay un mensaje de ese local sin leer de hace menos de esto, no se manda
// otro mail: una ráfaga de mensajes seguidos avisa una sola vez.
const BURST_WINDOW_MS = 5 * 60 * 1000;

export async function notifySupportMessage(opts: {
  tenantId: string;
  messageId: string;
  body: string;
  fileName: string | null;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.NOTIFY_EMAIL;
  if (!apiKey || !to) return;

  try {
    const previousUnread = await prisma.supportMessage.findFirst({
      where: {
        tenantId: opts.tenantId,
        fromBlend: false,
        readAt: null,
        id: { not: opts.messageId },
        createdAt: { gte: new Date(Date.now() - BURST_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (previousUnread) return;

    const tenant = await prisma.tenant.findUnique({
      where: { id: opts.tenantId },
      select: { name: true },
    });
    const name = tenant?.name ?? "Un local";
    const base = (process.env.NEXT_PUBLIC_BASE_URL ?? "https://blendpanel.vercel.app").replace(/\/$/, "");

    const lines = [
      `${name} te escribió por el asistente de Blend:`,
      "",
      opts.body || "(sin texto)",
    ];
    if (opts.fileName) lines.push("", `Adjunto: ${opts.fileName}`);
    lines.push("", `Responder: ${base}/blend-admin/mensajes`);

    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM ?? "Blend <onboarding@resend.dev>",
        to: [to],
        subject: `Mensaje de ${name} en Blend`,
        text: lines.join("\n"),
      }),
    });
    if (!res.ok) {
      console.error("Mail de aviso falló:", res.status, await res.text().catch(() => ""));
    }
  } catch (err) {
    console.error("Mail de aviso falló:", err);
  }
}
