import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { deactivateIntegration, requestIntegration } from "@/lib/integrations";
import { isIntegrationKey } from "@/lib/integrations-shared";
import { createSupportMessage } from "@/lib/inbox";
import { notifySupportMessage } from "@/lib/notify-email";
import { rateLimit, rlKey, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ action: z.enum(["request", "deactivate"]) });

// El local pide una integración o la da de baja (Fase 34). Pedirla no la
// enciende: le llega un aviso a Blend (asistente + mail) y Blend la confirma.
// Darla de baja es inmediato; el mes en curso se cobra igual, entero.
export async function POST(
  request: Request,
  { params }: { params: { key: string } }
) {
  const tenantId = requireTenantId(request);
  if (!isIntegrationKey(params.key)) {
    return NextResponse.json({ error: "Esa integración no existe." }, { status: 404 });
  }
  const key = params.key;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }

  const limit = await rateLimit(rlKey("integration", tenantId), 20, 600);
  if (!limit.ok) {
    return tooManyRequests("Hiciste muchos cambios seguidos.", limit.retryAfterSeconds);
  }

  if (parsed.data.action === "deactivate") {
    const result = await deactivateIntegration(tenantId, key);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  }

  const result = await requestIntegration(tenantId, key);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  // Aviso a Blend por el mismo canal que el resto de los mensajes del local.
  const catalog = await prisma.integration.findUnique({
    where: { key },
    select: { name: true },
  });
  const message = await createSupportMessage(tenantId, false, {
    body: `Quiero activar la integración "${catalog?.name ?? key}" en mi local.`,
    file: null,
  });
  waitUntil(
    notifySupportMessage({
      tenantId,
      messageId: message.id,
      body: message.body,
      fileName: null,
    })
  );

  return NextResponse.json({ ok: true });
}
