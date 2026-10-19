import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// Búsqueda de clientes PARA ATENCIÓN (la usa la cocina): encontrar a alguien por nombre o
// teléfono y contactarlo. Por diseño NO devuelve nada comercial: ni cantidad de pedidos, ni
// gasto, ni ticket, ni fechas de compra, ni mail, ni segmentos, ni consentimiento de
// marketing. Tampoco sirve para listar o exportar la base: hay que escribir una búsqueda
// (mínimo 3 caracteres) y devuelve como mucho MAX resultados.
const MIN_SEARCH = 3;
const MAX_RESULTS = 20;
// Direcciones y observaciones de entrega recientes que se muestran por cliente.
const MAX_ADDRESSES = 3;
const MAX_NOTES = 3;

export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const search = (new URL(request.url).searchParams.get("search") ?? "").trim();
  if (search.length < MIN_SEARCH) {
    return NextResponse.json(
      { error: `Escribí al menos ${MIN_SEARCH} caracteres para buscar.` },
      { status: 400 }
    );
  }

  const digits = search.replace(/\D/g, "");
  const customers = await prisma.customer.findMany({
    where: {
      tenantId,
      OR: [
        { firstName: { contains: search, mode: "insensitive" } },
        { lastName: { contains: search, mode: "insensitive" } },
        // Un teléfono se busca con 3 dígitos o más (el mismo mínimo).
        ...(digits.length >= MIN_SEARCH ? [{ phone: { contains: digits } }] : []),
      ],
    },
    select: { id: true, firstName: true, lastName: true, phone: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: MAX_RESULTS,
  });

  // Direcciones y observaciones de sus pedidos de envío, de la más reciente a la más vieja.
  // Solo se leen esos dos campos: nada de importes ni de estados.
  const orders = customers.length
    ? await prisma.order.findMany({
        where: {
          tenantId,
          customerId: { in: customers.map((c) => c.id) },
          deliveryAddress: { not: null },
        },
        select: { customerId: true, deliveryAddress: true, notes: true },
        orderBy: { createdAt: "desc" },
        take: 400,
      })
    : [];

  const byCustomer = new Map<string, { addresses: string[]; notes: string[] }>();
  for (const o of orders) {
    if (!o.customerId) continue;
    const entry = byCustomer.get(o.customerId) ?? { addresses: [], notes: [] };
    const address = o.deliveryAddress?.trim();
    if (address && !entry.addresses.includes(address) && entry.addresses.length < MAX_ADDRESSES) {
      entry.addresses.push(address);
    }
    const note = o.notes?.trim();
    if (note && !entry.notes.includes(note) && entry.notes.length < MAX_NOTES) {
      entry.notes.push(note);
    }
    byCustomer.set(o.customerId, entry);
  }

  return NextResponse.json(
    customers.map((c) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phone,
      addresses: byCustomer.get(c.id)?.addresses ?? [],
      notes: byCustomer.get(c.id)?.notes ?? [],
    }))
  );
}
