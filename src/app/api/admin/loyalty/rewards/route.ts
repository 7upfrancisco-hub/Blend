import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { loyaltyGate } from "@/lib/loyalty";
import { listLoyaltyRewards, type RewardStateFilter } from "@/lib/loyalty-panel";

export const dynamic = "force-dynamic";

const STATES = ["ALL", "AVAILABLE", "USED", "EXPIRED", "CANCELLED"];

// Beneficios emitidos (disponibles, utilizados, vencidos y anulados), paginados.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const qs = new URL(request.url).searchParams;
  const state = qs.get("state") ?? "ALL";
  if (!STATES.includes(state)) {
    return NextResponse.json({ error: "Estado inválido." }, { status: 400 });
  }
  const page = Math.max(1, Math.min(10_000, Number(qs.get("page")) || 1));
  return NextResponse.json(
    await listLoyaltyRewards(tenantId, {
      state: state as RewardStateFilter,
      search: (qs.get("search") ?? "").slice(0, 60),
      page,
    })
  );
}
