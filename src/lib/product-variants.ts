import { z } from "zod";

// Variantes de precio de un producto (Simple / Doble / Triple). Con variantes, el
// cliente elige una y su precio reemplaza al del producto. El producto guarda en
// `price` el precio de la más barata activa (la carta muestra "Desde"), así todo
// lo que lee `Product.price` (reportes, stock) sigue teniendo un valor coherente.

export const variantsSchema = z
  .array(
    z.object({
      // Presente en las que ya existían: se conserva el id (carritos y pedidos
      // en curso lo usan); sin id es una variante nueva.
      id: z.string().optional(),
      name: z
        .string()
        .trim()
        .min(1, "Cada variante necesita un nombre.")
        .max(40, "El nombre de una variante es demasiado largo (máximo 40 caracteres)."),
      price: z.number().positive("El precio de cada variante tiene que ser mayor a 0."),
      active: z.boolean().default(true),
    })
  )
  .max(12, "Un producto puede tener hasta 12 variantes.")
  .optional();

export type VariantsInput = z.infer<typeof variantsSchema>;

export const variantLabelSchema = z
  .string()
  .trim()
  .max(60, "El título de las variantes es demasiado largo (máximo 60 caracteres).")
  .nullable()
  .optional();

// Reglas al guardar: que se pueda elegir alguna y que no haya dos con el mismo
// nombre (el cliente no podría distinguirlas). null = todo en orden.
export function variantsError(variants: NonNullable<VariantsInput>): string | null {
  if (variants.length === 0) return null;
  if (!variants.some((v) => v.active)) {
    return "Dejá al menos una variante activa: si no, nadie podría pedir este producto.";
  }
  const seen = new Set<string>();
  for (const v of variants) {
    const key = v.name.trim().toLowerCase();
    if (seen.has(key)) return `Hay dos variantes llamadas "${v.name}".`;
    seen.add(key);
  }
  return null;
}

// Precio "desde": el de la variante activa más barata. null = sin variantes
// activas (el producto se vende por su precio normal).
export function cheapestVariantPrice(variants: { price: number; active: boolean }[]): number | null {
  const prices = variants.filter((v) => v.active).map((v) => v.price);
  return prices.length > 0 ? Math.min(...prices) : null;
}
