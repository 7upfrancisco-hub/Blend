import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { getCustomerConsent, setConsent } from "@/lib/marketing-consent";

export const dynamic = "force-dynamic";

// Consentimiento de un cliente para recibir promociones. Solo con Blend Marketing activa,
// y siempre acotado al local de la sesión.

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const data = await getCustomerConsent(tenantId, params.id);
  if (!data) return NextResponse.json({ error: "El cliente no existe." }, { status: 404 });
  return NextResponse.json(data);
}

// El local registra a mano que el cliente aceptó ("grant") o pidió la baja ("revoke"). La
// nota es obligatoria: queda como prueba de cómo y cuándo lo aceptó o lo pidió.
const bodySchema = z.object({
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  action: z.enum(["grant", "revoke"]),
  note: z
    .string()
    .trim()
    .min(3, "Anotá cómo lo aceptó o lo pidió el cliente (mínimo 3 letras).")
    .max(200, "La nota es demasiado larga (máximo 200 caracteres)."),
});

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }

  const result = await setConsent({
    tenantId,
    customerId: params.id,
    channel: parsed.data.channel,
    status: parsed.data.action === "grant" ? "GRANTED" : "REVOKED",
    source: "MANUAL",
    evidence: parsed.data.note,
    actor: getUserName(request),
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  const data = await getCustomerConsent(tenantId, params.id);
  return NextResponse.json(data);
}
