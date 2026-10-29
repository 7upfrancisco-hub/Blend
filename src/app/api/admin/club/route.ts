import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import { clubGate, getClubSettings, parseClubSettings, saveClubSettings } from "@/lib/club";
import { isLoyaltyEnabled } from "@/lib/loyalty";
import { isClubImageUrl } from "@/lib/club-shared";

export const dynamic = "force-dynamic";

// Contenido del Club del local (interruptor, título y landing de Inicio). Solo el gerente; 409 si el
// local no tiene la integración del Club activa. Además de la configuración devuelve si Fidelización
// está activa (sin ella el Club no se muestra aunque esté prendido) y los datos de la marca que el panel
// usa para mostrar los valores por defecto (color y personajes del pie de la carta).
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;
  const [settings, loyaltyActive, tenant, brand] = await Promise.all([
    getClubSettings(tenantId),
    isLoyaltyEnabled(tenantId),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }),
    prisma.settings.findUnique({
      where: { tenantId },
      select: { themeColor: true, footerImageLeftUrl: true, footerImageRightUrl: true },
    }),
  ]);
  return NextResponse.json({
    ...settings,
    loyaltyActive,
    slug: tenant?.slug ?? null,
    brandColor: brand?.themeColor ?? null,
    footerCharacters: [brand?.footerImageRightUrl, brand?.footerImageLeftUrl].filter(isClubImageUrl),
  });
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
