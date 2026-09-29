import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listBillableOrders } from "@/lib/billing";

export const dynamic = "force-dynamic";

// Detalle de los pedidos procesados de una factura (Fase 33), para el
// informe PDF que acompaña al comprobante. Super-admin: cualquier factura.
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const invoice = await prisma.invoice.findUnique({
    where: { id: params.id },
    select: { tenantId: true, period: true },
  });
  if (!invoice) {
    return NextResponse.json({ error: "La factura no existe." }, { status: 404 });
  }
  return NextResponse.json(await listBillableOrders(invoice.tenantId, invoice.period));
}
