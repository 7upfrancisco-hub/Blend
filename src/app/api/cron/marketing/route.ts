import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { processDueCampaigns } from "@/lib/marketing-dispatch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Corrida automática de Blend Marketing: envía las campañas programadas que ya les toca y retoma las
// que se cortaron por el horario o por el tope diario. La llama la tarea programada de Vercel
// (vercel.json) o cualquier otro programador externo.
//
// Es PÚBLICA pero exige el secreto CRON_SECRET en la cabecera "Authorization: Bearer <secreto>" (Vercel
// la manda sola cuando la variable existe). Sin CRON_SECRET configurado responde 503 y no hace nada.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Tarea programada sin configurar." }, { status: 503 });

  const sent = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const result = await processDueCampaigns();
  return NextResponse.json({ ok: true, ...result });
}
