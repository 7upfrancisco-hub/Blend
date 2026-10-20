import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { confirmCampaign, runDispatch } from "@/lib/marketing-dispatch";

export const dynamic = "force-dynamic";

// Confirma una campaña: congela a sus destinatarios y empieza el envío. Solo funciona si hay un
// proveedor conectado para el canal; si no, responde 409 con el motivo y no cambia nada.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const result = await confirmCampaign(tenantId, getUserName(request), params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // El envío corre aparte: quien confirmó no espera a que salgan todos los mensajes.
  waitUntil(runDispatch(tenantId, params.id).catch((err) => console.error("Marketing: falló el envío:", err)));
  return NextResponse.json(result.data, { status: 202 });
}
