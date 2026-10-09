import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantId } from "@/lib/tenant";
import {
  changeProgramStatus,
  deleteProgram,
  loyaltyGate,
  programInputSchema,
  updateProgram,
} from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// O se edita el programa (todos los campos) o se cambia su estado.
const patchSchema = z.union([
  z.object({ action: z.enum(["pause", "resume", "finish"]) }),
  z.object({ program: programInputSchema }),
]);

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const raw = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    // El primer error de un programa mal armado es más útil que el de la unión.
    const inner =
      raw && typeof raw === "object" && "program" in raw
        ? programInputSchema.safeParse((raw as { program: unknown }).program)
        : null;
    const message =
      (inner && !inner.success ? inner.error.issues[0]?.message : null) ?? "Datos inválidos.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  if ("action" in parsed.data) {
    const result = await changeProgramStatus(tenantId, params.id, parsed.data.action);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  }
  const result = await updateProgram(tenantId, params.id, parsed.data.program);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;
  const result = await deleteProgram(tenantId, params.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
