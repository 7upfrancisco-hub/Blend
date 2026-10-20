import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { marketingGate } from "@/lib/marketing";
import { rescheduleCampaign } from "@/lib/marketing-dispatch";
import { arDayAt } from "@/lib/marketing-policy";

export const dynamic = "force-dynamic";

// Cambia la fecha de envío de una campaña programada que todavía no empezó. Cuerpo:
// { date: "YYYY-MM-DD" } (sale ese día por la mañana) o { date: null } (que salga ya).
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const tenantId = requireTenantId(request);
  const gate = await marketingGate(tenantId);
  if (gate) return gate;

  const body = (await request.json().catch(() => null)) as { date?: string | null } | null;
  if (!body || !("date" in body)) return NextResponse.json({ error: "Falta la fecha." }, { status: 400 });
  const scheduledAt = body.date === null ? null : typeof body.date === "string" ? arDayAt(body.date) : undefined;
  if (scheduledAt === undefined || (body.date !== null && scheduledAt === null)) {
    return NextResponse.json({ error: "La fecha no es válida." }, { status: 400 });
  }

  const result = await rescheduleCampaign(tenantId, getUserName(request), params.id, scheduledAt);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ scheduledAt: result.data.scheduledAt?.toISOString() ?? null });
}
