import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { confirmCampaign, runDispatch } from "@/lib/marketing-dispatch";
import { arDayAt } from "@/lib/marketing-policy";

export const dynamic = "force-dynamic";

// Confirma una campaña: congela a sus destinatarios y empieza el envío (o la deja programada para un
// día, con el cuerpo { date: "YYYY-MM-DD" }: sale ese día por la mañana). Solo funciona si hay un
// proveedor conectado para el canal; si no, responde 409 con el motivo y no cambia nada.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  // Cuerpo opcional: sin fecha, el envío empieza ya.
  const body = (await request.json().catch(() => null)) as { date?: string | null } | null;
  let scheduledAt: Date | null = null;
  if (body?.date) {
    scheduledAt = arDayAt(body.date);
    if (!scheduledAt) return NextResponse.json({ error: "La fecha no es válida." }, { status: 400 });
  }

  const result = await confirmCampaign(tenantId, getUserName(request), params.id, new Date(), { scheduledAt });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // Programada para más adelante: no se envía nada ahora. Si no, el envío corre aparte: quien
  // confirmó no espera a que salgan todos los mensajes.
  if (!scheduledAt) {
    waitUntil(runDispatch(tenantId, params.id).catch((err) => console.error("Marketing: falló el envío:", err)));
  }
  return NextResponse.json(
    { recipients: result.data.recipients, eligible: result.data.eligible, scheduledAt: scheduledAt?.toISOString() ?? null },
    { status: 202 }
  );
}
