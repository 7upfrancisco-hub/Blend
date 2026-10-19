import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { SUPPORT_SUB_PREFIX } from "@/lib/permissions";
import { getUserName, getUserRole, requireTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// Quién está usando el panel (nombre y rol), para el encabezado y para que las pantallas sepan
// qué mostrar. El rol sale de la sesión validada por middleware.ts, nunca de lo que mande el
// navegador. Lo pueden usar el gerente y la cocina.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const username = getUserName(request);
  const role = getUserRole(request);
  if (!username || !role) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  // Soporte de Blend entrando a un local: no es un User de la base.
  if (username.startsWith(SUPPORT_SUB_PREFIX)) {
    return NextResponse.json({ username, name: "Soporte de Blend", role });
  }

  const user = await prisma.user.findFirst({
    where: { username, tenantId },
    select: { name: true },
  });
  return NextResponse.json({ username, name: user?.name ?? username, role });
}
