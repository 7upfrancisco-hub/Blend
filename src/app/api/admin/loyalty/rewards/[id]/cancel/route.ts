import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { RewardUnavailableError, cancelReward, loyaltyGate } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

const schema = z.object({
  reason: z.string().trim().min(3, "Indicá el motivo (mínimo 3 letras).").max(150, "El motivo es demasiado largo."),
});

// El local anula un beneficio disponible a mano (por ejemplo uno emitido por error).
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  try {
    const result = await cancelReward(tenantId, params.id, parsed.data.reason, getUserName(request));
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof RewardUnavailableError) {
      return NextResponse.json({ error: "Ese beneficio ya no está disponible." }, { status: 409 });
    }
    throw err;
  }
}
