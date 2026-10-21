import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantId } from "@/lib/tenant";
import {
  changeSurpriseStatus,
  deleteSurprise,
  surpriseGate,
  surpriseInputSchema,
  updateSurprise,
} from "@/lib/loyalty-surprise";

export const dynamic = "force-dynamic";

// O se edita la sorpresa (todos los campos) o se cambia su estado.
const patchSchema = z.union([
  z.object({ action: z.enum(["pause", "resume", "finish"]) }),
  z.object({ surprise: surpriseInputSchema }),
]);

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await surpriseGate(tenantId);
  if (gate) return gate;

  const raw = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    // El primer error de una sorpresa mal armada es más útil que el de la unión.
    const inner =
      raw && typeof raw === "object" && "surprise" in raw
        ? surpriseInputSchema.safeParse((raw as { surprise: unknown }).surprise)
        : null;
    const message =
      (inner && !inner.success ? inner.error.issues[0]?.message : null) ?? "Datos inválidos.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const result =
    "action" in parsed.data
      ? await changeSurpriseStatus(tenantId, params.id, parsed.data.action)
      : await updateSurprise(tenantId, params.id, parsed.data.surprise);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await surpriseGate(tenantId);
  if (gate) return gate;
  const result = await deleteSurprise(tenantId, params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
