import { NextResponse } from "next/server";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { getPublicClub } from "@/lib/club";

export const dynamic = "force-dynamic";

// Público (sin sesión): lo que muestra /[slug]/club sin identificarse (marca, historia, galería y
// las reglas de los programas). 404 si el local no tiene el Club activo y prendido.
export async function GET(
  _request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }
  const club = await getPublicClub(tenant.id, tenant.name);
  if (!club) {
    return NextResponse.json({ error: "Este local no tiene Club por ahora." }, { status: 404 });
  }
  return NextResponse.json(club);
}
