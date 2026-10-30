import { NextResponse } from "next/server";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { clientIp, rateLimit, rlKey } from "@/lib/rate-limit";
import { isClubEnabled } from "@/lib/club";
import { parseClubEvent, recordClubEvent } from "@/lib/club-events";

export const dynamic = "force-dynamic";

// Público (sin sesión): el Club avisa qué toca el visitante (abrir una sección, un favorito, los premios, empezar un
// pedido, elegir un premio). Sin datos personales; la IP solo se usa, hasheada, para poner un tope por hora. Responde
// siempre rápido y sin detalles: medir nunca tiene que molestar a quien navega.
export async function POST(
  request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant || !(await isClubEnabled(tenant.id))) return new NextResponse(null, { status: 204 });

  const event = parseClubEvent(await request.json().catch(() => null));
  if (!event) return NextResponse.json({ error: "Evento no válido." }, { status: 400 });

  const limit = await rateLimit(rlKey("club-event", tenant.id, clientIp(request)), 240, 3600);
  if (!limit.ok) return new NextResponse(null, { status: 204 });

  await recordClubEvent(tenant.id, event.type, event.target);
  return new NextResponse(null, { status: 204 });
}
