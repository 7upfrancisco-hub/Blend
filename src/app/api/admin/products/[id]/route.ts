import { NextResponse } from "next/server";
import { z } from "zod";
import { isForeignKeyViolation, prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { modifierLimitsSchema, productLimitsError } from "@/lib/modifier-limits";
import {
  cheapestVariantPrice,
  variantLabelSchema,
  variantsError,
  variantsSchema,
} from "@/lib/product-variants";

export const dynamic = "force-dynamic";

// URL absoluta externa o ruta subida por `/api/admin/upload` (Blob o `/uploads/...`).
const imageUrlSchema = z
  .string()
  .trim()
  .refine((v) => /^https?:\/\//.test(v) || v.startsWith("/"), {
    message: "La imagen debe ser una URL válida o una imagen subida.",
  });

const updateProductSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().trim().optional(),
  price: z.number().positive().optional(),
  discountPrice: z.number().positive().nullable().optional(),
  imageUrl: imageUrlSchema.nullable().optional(),
  categoryId: z.string().optional(),
  order: z.number().optional(),
  available: z.boolean().optional(),
  availableDelivery: z.boolean().optional(),
  availablePickup: z.boolean().optional(),
  modifierGroupIds: z.array(z.string()).optional(),
  // Mínimo/máximo propios de este producto por grupo (null = el del grupo).
  // Si no se manda, se conservan los que ya tenía.
  modifierLimits: modifierLimitsSchema,
  // Precios por variante. Si no se manda, se conservan las que tiene; [] las
  // quita todas (el producto vuelve a tener un solo precio).
  variants: variantsSchema,
  variantLabel: variantLabelSchema,
});

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  const parsed = updateProductSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const body = parsed.data;

  const existing = await prisma.product.findFirst({
    where: { id: params.id, tenantId },
  });
  if (!existing) {
    return NextResponse.json(
      { error: "El producto no existe." },
      { status: 404 }
    );
  }

  const existingVariants = await prisma.productVariant.findMany({
    where: { productId: params.id },
    select: { id: true, price: true, active: true },
  });
  if (body.variants) {
    const variantProblem = variantsError(body.variants);
    if (variantProblem) {
      return NextResponse.json({ error: variantProblem }, { status: 400 });
    }
  }
  // Con variantes, el precio del producto es el de la más barata y el descuento
  // no se usa (cada variante tiene su precio).
  const effectiveVariants = body.variants ?? existingVariants;
  const hasVariants = effectiveVariants.length > 0;

  const effectivePrice = body.price ?? existing.price;
  const effectiveDiscount =
    body.discountPrice === undefined ? existing.discountPrice : body.discountPrice;
  if (!hasVariants && effectiveDiscount !== null && effectiveDiscount >= effectivePrice) {
    return NextResponse.json(
      { error: "El precio con descuento debe ser menor al precio normal." },
      { status: 400 }
    );
  }

  if (body.categoryId) {
    const category = await prisma.category.findFirst({
      where: { id: body.categoryId, tenantId },
    });
    if (!category) {
      return NextResponse.json(
        { error: "La categoría seleccionada no existe." },
        { status: 400 }
      );
    }
  }

  let groupIds: string[] | undefined;
  // Límites propios que quedan por grupo: los que manda el formulario o, si no
  // manda ninguno, los que el producto ya tenía.
  const limitFor = new Map<string, { min: number | null; max: number | null }>();
  if (body.modifierGroupIds) {
    groupIds = [...new Set(body.modifierGroupIds)];
    if (body.modifierLimits) {
      for (const l of body.modifierLimits) {
        limitFor.set(l.groupId, { min: l.min ?? null, max: l.max ?? null });
      }
    } else {
      const current = await prisma.productModifierGroup.findMany({
        where: { productId: params.id },
        select: { groupId: true, minOverride: true, maxOverride: true },
      });
      for (const c of current) {
        limitFor.set(c.groupId, { min: c.minOverride, max: c.maxOverride });
      }
    }
    if (groupIds.length > 0) {
      const groups = await prisma.modifierGroup.findMany({
        where: { id: { in: groupIds }, active: true, tenantId },
        include: { options: true },
      });
      if (groups.length !== groupIds.length) {
        return NextResponse.json(
          { error: "Alguno de los grupos de adicionales no existe o está inactivo." },
          { status: 400 }
        );
      }
      const limitsError = productLimitsError(
        groups,
        groupIds.map((groupId) => ({ groupId, ...limitFor.get(groupId) }))
      );
      if (limitsError) {
        return NextResponse.json({ error: limitsError }, { status: 400 });
      }
    }
  }

  const {
    modifierGroupIds: _ignored,
    modifierLimits: _ignoredLimits,
    variants: _ignoredVariants,
    variantLabel,
    ...scalars
  } = body;
  const data = hasVariants
    ? {
        ...scalars,
        price: cheapestVariantPrice(effectiveVariants) ?? existing.price,
        discountPrice: null,
        variantLabel: variantLabel === undefined ? existing.variantLabel : variantLabel || null,
      }
    : { ...scalars, variantLabel: null };

  const product = await prisma.$transaction(async (tx) => {
    const updated = await tx.product.update({
      where: { id: params.id },
      data,
    });

    if (body.variants) {
      // Las que ya existían se actualizan (conservan su id); las nuevas se crean y
      // las que ya no vienen se borran.
      const knownIds = new Set(existingVariants.map((v) => v.id));
      const keptIds = new Set(
        body.variants.map((v) => v.id).filter((id): id is string => !!id && knownIds.has(id))
      );
      await tx.productVariant.deleteMany({
        where: { productId: params.id, id: { notIn: [...keptIds] } },
      });
      for (const [index, v] of body.variants.entries()) {
        if (v.id && keptIds.has(v.id)) {
          await tx.productVariant.update({
            where: { id: v.id },
            data: { name: v.name, price: v.price, active: v.active, order: index },
          });
        } else {
          await tx.productVariant.create({
            data: {
              productId: params.id,
              name: v.name,
              price: v.price,
              active: v.active,
              order: index,
            },
          });
        }
      }
    }

    if (groupIds) {
      await tx.productModifierGroup.deleteMany({
        where: { productId: params.id },
      });
      await tx.productModifierGroup.createMany({
        data: groupIds.map((groupId, index) => ({
          productId: params.id,
          groupId,
          order: index,
          minOverride: limitFor.get(groupId)?.min ?? null,
          maxOverride: limitFor.get(groupId)?.max ?? null,
        })),
      });
    }

    return updated;
  });

  return NextResponse.json(product);
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const tenantId = requireTenantId(request);
  // Se puede borrar siempre. Los pedidos que incluían este producto conservan
  // el nombre/precio/opciones como snapshot; su `productId` pasa a null
  // (`onDelete: SetNull` en OrderItem). Los grupos de adicionales asignados se
  // borran en cascada.
  const existing = await prisma.product.findFirst({
    where: { id: params.id, tenantId },
  });
  if (!existing) {
    return NextResponse.json({ error: "El producto no existe." }, { status: 404 });
  }
  try {
    await prisma.product.delete({ where: { id: params.id } });
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      return NextResponse.json(
        {
          error:
            "No se pudo borrar: el producto tiene pedidos asociados y la base de datos todavía no permite conservarlos como historial. Contactá soporte para actualizar la restricción de la base de datos.",
        },
        { status: 409 }
      );
    }
    throw err;
  }
  return new NextResponse(null, { status: 204 });
}
