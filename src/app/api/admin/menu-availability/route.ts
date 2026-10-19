import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { getActor, recordAudit } from "@/lib/audit";
import { getSoldOut } from "@/lib/stock-availability";

export const dynamic = "force-dynamic";

// Menú operativo: lo que la cocina puede hacer durante el turno con la carta, que es marcar un
// producto o un adicional como DISPONIBLE o AGOTADO. Nada más: no hay precios, costos, ni forma
// de crear, borrar o editar nada del catálogo (eso sigue siendo del gerente). Por eso las
// respuestas no llevan ningún importe.

// Lista de productos (por categoría) y de adicionales (por grupo) con su estado.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const [categories, groups, soldOut] = await Promise.all([
    prisma.category.findMany({
      where: { tenantId },
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        products: {
          orderBy: { order: "asc" },
          select: { id: true, name: true, available: true },
        },
      },
    }),
    prisma.modifierGroup.findMany({
      where: { tenantId, active: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        options: { orderBy: { title: "asc" }, select: { id: true, title: true, active: true } },
      },
    }),
    getSoldOut(tenantId),
  ]);

  return NextResponse.json({
    categories: categories
      .filter((c) => c.products.length > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        products: c.products.map((p) => ({
          id: p.id,
          name: p.name,
          available: p.available,
          // Agotado solo por falta de insumos (lo calcula el control de stock): informativo.
          outOfStock: soldOut.products.has(p.id),
        })),
      })),
    groups: groups
      .filter((g) => g.options.length > 0)
      .map((g) => ({
        id: g.id,
        name: g.name,
        options: g.options.map((o) => ({
          id: o.id,
          name: o.title,
          available: o.active,
          outOfStock: soldOut.options.has(o.id),
        })),
      })),
  });
}

const bodySchema = z.object({
  type: z.enum(["product", "option"]),
  id: z.string().min(1),
  // El estado que se quiere, no "invertir el actual": así dos personas que lo marcan a la vez
  // no se deshacen entre sí y repetir la orden no cambia nada.
  available: z.boolean(),
});

export async function PATCH(request: Request) {
  const tenantId = requireTenantId(request);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const { type, id, available } = parsed.data;

  // El producto / adicional tiene que ser DE ESTE local (nunca por un id de otro).
  const target =
    type === "product"
      ? await prisma.product.findFirst({
          where: { id, tenantId },
          select: { name: true, available: true },
        })
      : await prisma.modifierOption
          .findFirst({
            where: { id, group: { tenantId } },
            select: { title: true, active: true, group: { select: { name: true } } },
          })
          .then((o) => (o ? { name: `${o.title} (${o.group.name})`, available: o.active } : null));
  if (!target) {
    return NextResponse.json({ error: "No existe en este local." }, { status: 404 });
  }

  // Solo se escribe (y se audita) si el estado realmente cambia.
  if (target.available !== available) {
    await prisma.$transaction(async (tx) => {
      const res =
        type === "product"
          ? await tx.product.updateMany({
              where: { id, tenantId, available: !available },
              data: { available },
            })
          : await tx.modifierOption.updateMany({
              where: { id, group: { tenantId }, active: !available },
              data: { active: available },
            });
      // Si otra persona lo cambió justo antes, no hay nada que registrar.
      if (res.count === 0) return;
      await recordAudit(tx, {
        tenantId,
        actor: getActor(request),
        action: type === "product" ? "PRODUCT_AVAILABILITY" : "OPTION_AVAILABILITY",
        entityType: "MENU",
        entityId: id,
        entityLabel: `${type === "product" ? "Producto" : "Adicional"} ${target.name}`,
        before: { available: target.available },
        after: { available },
      });
    });
  }

  return NextResponse.json({ type, id, available });
}
