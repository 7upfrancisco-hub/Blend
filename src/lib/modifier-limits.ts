import { z } from "zod";
import { modifierGroupError } from "@/lib/modifier-rules";

// Mínimo y máximo de un grupo de adicionales PARA UN PRODUCTO. Cada producto
// puede tener los suyos (ProductModifierGroup.minOverride / maxOverride); si no,
// rige lo del grupo. Así un mismo grupo ("Gustos") admite cantidades distintas
// según el producto (por ejemplo 1/4 kg: hasta 3 gustos; 1 kg: hasta 4).

interface PmgLike {
  minOverride: number | null;
  maxOverride: number | null;
  group: { min: number; max: number };
}

export function effectiveMin(pmg: PmgLike): number {
  return pmg.minOverride ?? pmg.group.min;
}

export function effectiveMax(pmg: PmgLike): number {
  return pmg.maxOverride ?? pmg.group.max;
}

// Los grupos de un producto tal como los consumen la carta, la comanda y el
// panel: `min` y `max` ya son los efectivos de ese producto (así nada del lado
// del cliente tiene que saber de excepciones), y se agregan los valores propios
// para que el formulario del producto pueda mostrarlos.
export function flattenProductGroups<G extends { min: number; max: number }>(
  pmgs: (PmgLike & { group: G })[]
) {
  return pmgs.map((pmg) => ({
    ...pmg.group,
    min: effectiveMin(pmg),
    max: effectiveMax(pmg),
    minOverride: pmg.minOverride,
    maxOverride: pmg.maxOverride,
  }));
}

// --- Validación al guardar un producto ---------------------------------------

// Límites propios que manda el formulario del producto, por grupo. null o
// ausente = usar el del grupo.
export const modifierLimitsSchema = z
  .array(
    z.object({
      groupId: z.string(),
      min: z.number().int().min(0).max(99).nullable().optional(),
      max: z.number().int().min(0).max(99).nullable().optional(),
    })
  )
  .optional();

export type ModifierLimitsInput = z.infer<typeof modifierLimitsSchema>;

// Revisa que, con los límites propios aplicados, ningún grupo del producto quede
// imposible de cumplir (mínimo mayor que el máximo, o mayor que las opciones
// activas): el cliente no podría finalizar la compra de ese producto.
export function productLimitsError(
  groups: {
    id: string;
    name: string;
    min: number;
    max: number;
    active: boolean;
    allowRepeat: boolean;
    options: { active: boolean }[];
  }[],
  limits: ModifierLimitsInput
): string | null {
  const byGroup = new Map((limits ?? []).map((l) => [l.groupId, l]));
  for (const g of groups) {
    const l = byGroup.get(g.id);
    const problem = modifierGroupError({
      min: l?.min ?? g.min,
      max: l?.max ?? g.max,
      active: g.active,
      allowRepeat: g.allowRepeat,
      activeOptions: g.options.filter((o) => o.active).length,
    });
    if (problem) return `Adicional "${g.name}": ${problem}`;
  }
  return null;
}
