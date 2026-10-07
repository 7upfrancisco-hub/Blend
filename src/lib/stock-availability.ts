import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Qué se agotó, para ocultarlo de la carta pública. Server-only.
//
// Solo corre si el local prendió el stock Y el ajuste "ocultar lo agotado"; si no,
// devuelve vacío sin consultar nada (cero costo para los demás locales).
//
//  - Un PRODUCTO se agotó si algún insumo de su receta base (la que aplica siempre)
//    no alcanza para una unidad.
//  - Un ADICIONAL / GUSTO se agotó si el insumo que suma no alcanza, o el insumo del
//    gusto (reparto) está en cero.
// (Lo que hace falta para que un producto quede sin opciones suficientes lo resuelve
// quien arma la carta, que conoce los grupos.)

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

export interface SoldOut {
  products: Set<string>;
  options: Set<string>;
}

const EMPTY = (): SoldOut => ({ products: new Set(), options: new Set() });

export async function getSoldOut(tenantId: string): Promise<SoldOut> {
  const settings = await prisma.settings.findUnique({
    where: { tenantId },
    select: { stockEnabled: true, stockAutoHide: true },
  });
  if (!settings?.stockEnabled || !settings.stockAutoHide) return EMPTY();

  const [items, baseLines, optionLines] = await Promise.all([
    prisma.stockItem.findMany({ where: { tenantId }, select: { id: true, quantity: true } }),
    prisma.recipeLine.findMany({
      where: { tenantId, appliesTo: "ALWAYS" },
      select: { productId: true, itemId: true, quantity: true },
    }),
    prisma.optionRecipeLine.findMany({
      where: { tenantId, effect: { in: ["ADD", "SPLIT"] } },
      select: { optionId: true, itemId: true, effect: true, quantity: true },
    }),
  ]);
  const qty = new Map(items.map((i) => [i.id, D(i.quantity)]));

  const out = EMPTY();
  for (const l of baseLines) {
    const have = qty.get(l.itemId);
    if (have && have.lt(D(l.quantity))) out.products.add(l.productId);
  }
  for (const l of optionLines) {
    const have = qty.get(l.itemId);
    if (!have) continue;
    const short = l.effect === "SPLIT" ? have.lte(0) : have.lt(D(l.quantity));
    if (short) out.options.add(l.optionId);
  }
  return out;
}

// Para rechazar un pedido público que incluya algo agotado. null = todo en orden.
export async function soldOutError(
  tenantId: string,
  items: { productId: string; optionIds?: string[] }[]
): Promise<string | null> {
  const soldOut = await getSoldOut(tenantId);
  if (!soldOut.products.size && !soldOut.options.size) return null;

  const badProducts = [...new Set(items.map((i) => i.productId).filter((id) => soldOut.products.has(id)))];
  const badOptions = [
    ...new Set(items.flatMap((i) => i.optionIds ?? []).filter((id) => soldOut.options.has(id))),
  ];
  if (!badProducts.length && !badOptions.length) return null;

  const [products, options] = await Promise.all([
    badProducts.length
      ? prisma.product.findMany({ where: { id: { in: badProducts }, tenantId }, select: { name: true } })
      : [],
    badOptions.length
      ? prisma.modifierOption.findMany({ where: { id: { in: badOptions } }, select: { title: true } })
      : [],
  ]);
  const names = [...products.map((p) => p.name), ...options.map((o) => o.title)];
  return `Se agotó: ${names.join(", ")}. Sacalo del pedido y probá de nuevo.`;
}
