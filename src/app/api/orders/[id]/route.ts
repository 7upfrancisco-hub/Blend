import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { orderInclude } from "@/lib/orders";
import { toPublicOrder } from "@/lib/public-order";

export const dynamic = "force-dynamic";

// Publico (sin auth): pagina de seguimiento del pedido para el cliente final.
// El id (cuid) no es adivinable, por eso no requiere login (mismo modelo de
// confianza que un link de confirmacion de compra tipico).
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const order = await prisma.order.findUnique({
    where: { id: params.id },
    include: orderInclude,
  });

  if (!order) {
    return NextResponse.json(
      { error: "Pedido no encontrado." },
      { status: 404 }
    );
  }

  // Solo los campos que necesita el seguimiento (ver toPublicOrder): sin datos
  // del cliente, del repartidor ni de la pasarela de pago.
  return NextResponse.json(toPublicOrder(order));
}
