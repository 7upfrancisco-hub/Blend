import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listForTenant } from "@/lib/integrations";

export const dynamic = "force-dynamic";

// Integraciones de un local para su ficha en /blend-admin (Fase 34): el
// catálogo completo con el estado y las condiciones de cobro de este local.
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: params.id },
    select: { billingStartsAt: true },
  });
  if (!tenant) {
    return NextResponse.json({ error: "El local no existe." }, { status: 404 });
  }
  return NextResponse.json({
    billingActive: !!tenant.billingStartsAt,
    items: await listForTenant(params.id),
  });
}
