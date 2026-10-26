import { NextResponse } from "next/server";
import { getActor } from "@/lib/audit";
import { requireTenantId } from "@/lib/tenant";
import { fiscalGate, fiscalResponse, issueInvoice, receiverInputSchema } from "@/lib/fiscal";

export const dynamic = "force-dynamic";
// Pedir el CAE a ARCA puede tardar; con el margen de la transacción no se corta a los 10 s.
export const maxDuration = 60;

// Emite la factura electrónica del pedido. Cuerpo opcional: { docType: 99 | 96, docNumber?, name? }
// (consumidor final por defecto).
export async function POST(request: Request, { params }: { params: { orderId: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await fiscalGate(tenantId);
  if (gate) return gate;

  const raw = await request.json().catch(() => ({}));
  const parsed = receiverInputSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos." }, { status: 400 });
  }
  return fiscalResponse(await issueInvoice(tenantId, params.orderId, parsed.data, getActor(request)), 201);
}
