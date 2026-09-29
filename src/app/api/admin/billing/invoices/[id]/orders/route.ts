import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { listBillableOrders } from "@/lib/billing";

export const dynamic = "force-dynamic";

// Detalle de los pedidos procesados de una factura (Fase 33), para el
// informe PDF de "Mis facturas". Solo facturas del propio local.
export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const invoice = await prisma.invoice.findFirst({
    where: { id: params.id, tenantId },
    select: { period: true },
  });
  if (!invoice) {
    return NextResponse.json({ error: "La factura no existe." }, { status: 404 });
  }
  return NextResponse.json(await listBillableOrders(tenantId, invoice.period));
}
