import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import { clubGate, getClubSettings, parseClubSettings, saveClubSettings } from "@/lib/club";
import { isLoyaltyEnabled } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// Contenido del Club del local (historia, galería y el interruptor). Solo el gerente; 409 si el
// local no tiene la integración del Club activa. Además de la configuración devuelve si
// Fidelización está activa, porque sin ella el Club no se muestra aunque esté prendido.
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;
  const [settings, loyaltyActive, tenant] = await Promise.all([
    getClubSettings(tenantId),
    isLoyaltyEnabled(tenantId),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }),
  ]);
  return NextResponse.json({ ...settings, loyaltyActive, slug: tenant?.slug ?? null });
}

export async function PUT(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;
  const parsed = parseClubSettings(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  return NextResponse.json(await saveClubSettings(tenantId, parsed.data));
}
