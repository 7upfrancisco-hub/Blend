import { NextResponse } from "next/server";
import { flattenProductGroups, modifierLimitsSchema, productLimitsError } from "@/lib/modifier-limits";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import {
  cheapestVariantPrice,
  variantLabelSchema,
  variantsError,
  variantsSchema,
} from "@/lib/product-variants";

export const dynamic = "force-dynamic";

// Acepta una URL absoluta (imagen externa pegada a mano) o una ruta subida por
// `/api/admin/upload` (absoluta de Vercel Blob, o relativa `/uploads/...` en el
// fallback de dev).
const imageUrlSchema = z
  .string()
  .trim()
  .refine((v) => /^https?:\/\//.test(v) || v.startsWith("/"), {
    message: "La imagen debe ser una URL válida o una imagen subida.",
  });

export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const products = await prisma.product.findMany({
    where: { tenantId },
    orderBy: { order: "asc" },
    include: {
      category: true,
      modifierGroups: {
        orderBy: { order: "asc" },
        include: { group: { include: { options: true } } },
      },
      variants: { orderBy: { order: "asc" } },
    },
  });

  const result = products.map((product) => {
    const { modifierGroups, ...rest } = product;
    return {
      ...rest,
      modifierGroups: flattenProductGroups(modifierGroups),
    };
  });

  return NextResponse.json(result);
}

const productSchema = z
  .object({
    name: z.string().trim().min(1),
    description: z.string().trim().optional(),
    price: z.number().positive(),
    discountPrice: z.number().positive().optional(),
    imageUrl: imageUrlSchema.optional(),
    categoryId: z.string(),
    available: z.boolean().default(true),
    availableDelivery: z.boolean().default(true),
    availablePickup: z.boolean().default(true),
    modifierGroupIds: z.array(z.string()).default([]),
    // Mínimo/máximo propios de este producto por grupo (null = el del grupo).
    modifierLimits: modifierLimitsSchema,
    // Precios por variante (Simple / Doble / Triple). Con variantes, el precio
    // del producto se calcula (la más barata) y el descuento no se usa.
    variants: variantsSchema,
    variantLabel: variantLabelSchema,
  })
  .refine(
    (data) =>
      !data.variants?.length ||
      data.discountPrice === undefined ||
      data.discountPrice < data.price,
    {
      message: "El precio con descuento debe ser menor al precio normal.",
      path: ["discountPrice"],
    }
  );

export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const parsed = productSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const body = parsed.data;

  const variants = body.variants ?? [];
  const variantProblem = variantsError(variants);
  if (variantProblem) {
    return NextResponse.json({ error: variantProblem }, { status: 400 });
  }

  const category = await prisma.category.findFirst({
    where: { id: body.categoryId, tenantId },
  });
  if (!category) {
    return NextResponse.json(
      { error: "La categoría seleccionada no existe." },
      { status: 400 }
    );
  }

  const lastInCategory = await prisma.product.findFirst({
    where: { categoryId: body.categoryId, tenantId },
    orderBy: { order: "desc" },
    select: { order: true },
  });
  const order = (lastInCategory?.order ?? -10) + 10;

  const groupIds = [...new Set(body.modifierGroupIds)];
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
    const limitsError = productLimitsError(groups, body.modifierLimits);
    if (limitsError) {
      return NextResponse.json({ error: limitsError }, { status: 400 });
    }
  }
  const limitFor = new Map((body.modifierLimits ?? []).map((l) => [l.groupId, l]));

  const product = await prisma.product.create({
    data: {
      name: body.name,
      description: body.description,
      price: cheapestVariantPrice(variants) ?? body.price,
      discountPrice: variants.length > 0 ? null : body.discountPrice,
      variantLabel: variants.length > 0 ? body.variantLabel || null : null,
      imageUrl: body.imageUrl,
      categoryId: body.categoryId,
      order,
      available: body.available,
      availableDelivery: body.availableDelivery,
      availablePickup: body.availablePickup,
      tenantId,
      modifierGroups: {
        create: groupIds.map((groupId, index) => ({
          groupId,
          order: index,
          minOverride: limitFor.get(groupId)?.min ?? null,
          maxOverride: limitFor.get(groupId)?.max ?? null,
        })),
      },
      variants: {
        create: variants.map((v, index) => ({
          name: v.name,
          price: v.price,
          active: v.active,
          order: index,
        })),
      },
    },
    include: { category: true },
  });

  return NextResponse.json(product, { status: 201 });
}
