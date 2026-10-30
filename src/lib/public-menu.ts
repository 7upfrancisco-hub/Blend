import { flattenProductGroups } from "@/lib/modifier-limits";
import { prisma } from "@/lib/prisma";
import { getSoldOut } from "@/lib/stock-availability";

// La carta que ve el cliente: categorías con sus productos disponibles. La usan la carta (/api/[tenant]/menu) y
// el Club (para mostrar los favoritos con el mismo criterio de disponibilidad). Solo server.
export async function getPublicMenu(tenantId: string) {
  const categories = await prisma.category.findMany({
    where: { tenantId },
    orderBy: { order: "asc" },
    include: {
      products: {
        // Un producto sin stock / desactivado no se muestra en la carta.
        where: { available: true },
        orderBy: { order: "asc" },
        include: {
          modifierGroups: {
            orderBy: { order: "asc" },
            include: {
              group: {
                include: {
                  options: { orderBy: { title: "asc" } },
                },
              },
            },
          },
          // Solo las variantes que se pueden elegir.
          variants: { where: { active: true }, orderBy: { order: "asc" } },
        },
      },
    },
  });

  const result = categories
    // Una categoría sin productos visibles no aparece en la carta.
    .filter((category) => category.products.length > 0)
    .map((category) => ({
      ...category,
      products: category.products.map((product) => {
        const { modifierGroups, ...rest } = product;
        return {
          ...rest,
          modifierGroups: flattenProductGroups(modifierGroups),
        };
      }),
    }));

  // Stock: si el local pidió ocultar lo que se agota, se sacan de la carta los
  // productos cuyo insumo no alcanza y los adicionales/gustos sin stock; y un
  // producto al que no le quedan opciones suficientes para cumplir el mínimo de un
  // grupo tampoco se muestra (no se podría pedir). Sin ese ajuste no cuesta nada.
  const soldOut = await getSoldOut(tenantId);
  if (!soldOut.products.size && !soldOut.options.size) return result;
  return result
    .map((category) => ({
      ...category,
      products: category.products
        .filter((p) => !soldOut.products.has(p.id))
        .map((p) => ({
          ...p,
          modifierGroups: p.modifierGroups.map((g) => ({
            ...g,
            options: g.options.filter((o) => !soldOut.options.has(o.id)),
          })),
        }))
        .filter((p) =>
          p.modifierGroups.every(
            (g) => {
              if (!g.active) return true;
              const activeCount = g.options.filter((o) => o.active).length;
              // Si se puede repetir, con una opción disponible alcanza.
              return g.allowRepeat ? g.min === 0 || activeCount > 0 : g.min <= activeCount;
            }
          )
        ),
    }))
    .filter((category) => category.products.length > 0);
}
