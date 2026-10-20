import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { countPending, runDispatch } from "@/lib/marketing-dispatch";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
// Una tanda son hasta 50 mails: con la demora de un proveedor real puede pasar de los 10 s.
export const maxDuration = 60;

// Envía UNA tanda de una campaña confirmada y devuelve cuánto queda. La pantalla la llama de a una
// hasta que no queda nada (o se corta por horario, tope diario o pausa). Es seguro llamarla de más
// o desde dos lugares a la vez: cada mensaje se reserva antes de enviarse y nunca sale dos veces.
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const campaign = await prisma.marketingCampaign.findFirst({
    where: { id: params.id, tenantId },
    select: { status: true },
  });
  if (!campaign) return NextResponse.json({ error: "La campaña no existe." }, { status: 404 });

  const result = await runDispatch(tenantId, params.id);
  const remaining = await countPending(tenantId, params.id);
  const status = (
    await prisma.marketingCampaign.findFirst({ where: { id: params.id, tenantId }, select: { status: true } })
  )?.status;
  return NextResponse.json({ ...result, remaining, status });
}
