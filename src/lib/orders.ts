import { Prisma } from "@prisma/client";
import { soldOutError } from "@/lib/stock-availability";
import { effectiveMax, effectiveMin } from "@/lib/modifier-limits";
import { nextOrderNumber } from "@/lib/order-number";
import { z } from "zod";
import { recordAudit, type Actor } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { normalizeArPhone } from "@/lib/phone";
import { priceCoupon } from "@/lib/coupons";
import {
  RewardUnavailableError,
  consumeReward,
  findCustomerByPhoneAndEmail,
  IDENTITY_MISMATCH_MESSAGE,
  priceReward,
} from "@/lib/loyalty";
import { priceAutomaticDiscounts, type PricingLine } from "@/lib/discount-pricing";
import { pointInPolygon, type LatLng } from "@/lib/geo";
import { paymentAvailability } from "@/lib/payment-availability";

// Lógica compartida de creación de pedidos. La usan dos rutas:
//  - POST /api/orders        (checkout público, respeta el estado del local)
//  - POST /api/admin/orders  (carga manual desde /comanda, con sesión)
// Nunca se confía en precios/selecciones que llegan del cliente: se revalida
// todo contra la base y el total se recalcula acá.

export const createOrderSchema = z
  .object({
    orderType: z.enum(["PICKUP", "DELIVERY"]),
    customerFirstName: z.string().trim().min(1).max(60, "El nombre es demasiado largo."),
    customerLastName: z.string().trim().min(1).max(60, "El apellido es demasiado largo."),
    customerPhone: z.string().trim().min(1).max(30, "El teléfono es demasiado largo."),
    customerEmail: z.string().trim().email().max(120, "El email es demasiado largo.").optional(),
    deliveryAddress: z.string().trim().min(1).max(200, "La dirección es demasiado larga.").optional(),
    // Coordenadas del punto elegido en el autocompletar de Google del
    // checkout — se usan para ubicar la dirección real dentro de las zonas
    // de envío del local (ver resolveDeliveryZone). Los pedidos cargados a
    // mano desde /comanda no siempre las tienen (el staff puede tipear
    // cualquier dirección), así que quedan opcionales ahí; sin ellas, un
    // pedido de retiro no las necesita y uno de envío simplemente no se
    // valida contra ninguna zona con polígono.
    deliveryLat: z.number().optional(),
    deliveryLng: z.number().optional(),
    notes: z.string().max(300, "La aclaración es demasiado larga (máximo 300 caracteres).").optional(),
    paymentMethod: z.enum(["CASH", "MP", "BANK_TRANSFER"]),
    changeFor: z.number().positive().max(10_000_000).optional(),
    couponCode: z.string().trim().max(40, "El código de cupón es demasiado largo.").optional(),
    // Beneficio de Fidelización: el cliente se identifica con el teléfono y el email
    // del pedido y elige uno de sus beneficios. No se combina con cupón.
    loyaltyRewardId: z.string().trim().max(60).optional(),
    // Casilla de la carta: el cliente acepta recibir promociones por email (Blend
    // Marketing). Solo la usa el checkout público; la carga manual la ignora.
    marketingOptIn: z.boolean().optional(),
    // Topes para que un pedido armado a mano no pueda traer miles de líneas,
    // cantidades absurdas ni textos enormes (que además rompen el ticket).
    items: z
      .array(
        z.object({
          productId: z.string().max(60),
          quantity: z.number().int().positive().max(99, "Máximo 99 unidades por producto."),
          notes: z.string().max(200, "La nota de un producto es demasiado larga.").optional(),
          optionIds: z.array(z.string().max(60)).max(40).optional(),
        })
      )
      .min(1)
      .max(60, "El pedido tiene demasiados productos."),
  })
  .refine((data) => data.orderType !== "DELIVERY" || !!data.deliveryAddress, {
    message: "Falta la dirección de envío.",
    path: ["deliveryAddress"],
  })
  .refine((data) => data.paymentMethod === "CASH" || data.changeFor === undefined, {
    message: "El vuelto solo aplica para pagos en efectivo.",
    path: ["changeFor"],
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const orderInclude = {
  items: { include: { options: true } },
  payment: true,
  driver: { select: { id: true, name: true, phone: true } },
  couponRedemption: {
    select: { discountAmount: true, coupon: { select: { code: true } } },
  },
  discountApplications: {
    select: { discountId: true, title: true, amount: true },
  },
} satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{
  include: typeof orderInclude;
}>;

export type CreateOrderResult =
  | { ok: true; order: OrderWithRelations }
  | { ok: false; status: number; error: string };

// --- Validación + precios de ítems (compartido entre crear y editar) ---------

export interface ItemInput {
  productId: string;
  quantity: number;
  notes?: string;
  optionIds?: string[];
}

type ResolvedItems =
  | {
      ok: true;
      create: Prisma.OrderItemUncheckedCreateWithoutOrderInput[];
      itemsTotal: number;
      pricingLines: PricingLine[];
    }
  | { ok: false; status: number; error: string };

// Revalida cada ítem contra la base (producto existe / disponible en el canal /
// adicionales válidos y dentro de min-max) y arma el `create` anidado con los
// precios recalculados. Nunca confía en lo que manda el cliente.
export async function resolveItems(
  items: ItemInput[],
  orderType: "PICKUP" | "DELIVERY",
  tenantId: string
): Promise<ResolvedItems> {
  const productIds = [...new Set(items.map((i) => i.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, tenantId },
    include: {
      modifierGroups: {
        include: { group: { include: { options: true } } },
      },
      variants: true,
    },
  });

  if (products.length !== productIds.length) {
    return { ok: false, status: 400, error: "Alguno de los productos ya no existe." };
  }

  const productMap = new Map(products.map((p) => [p.id, p]));

  for (const item of items) {
    const product = productMap.get(item.productId)!;

    if (!product.available) {
      return { ok: false, status: 400, error: `${product.name} ya no está disponible.` };
    }
    if (orderType === "DELIVERY" && !product.availableDelivery) {
      return {
        ok: false,
        status: 400,
        error: `${product.name} no está disponible para envío a domicilio.`,
      };
    }
    if (orderType === "PICKUP" && !product.availablePickup) {
      return {
        ok: false,
        status: 400,
        error: `${product.name} no está disponible para retiro en el local.`,
      };
    }

    // La variante elegida (Simple / Doble / Triple) viaja en `optionIds` junto con
    // los adicionales: se separa acá. Un producto con variantes pide exactamente
    // una, activa; uno sin variantes no admite ninguna.
    const variantIds = new Set(product.variants.map((v) => v.id));
    const chosenVariants = (item.optionIds ?? []).filter((id) => variantIds.has(id));
    if (product.variants.length > 0) {
      const variant = product.variants.find((v) => v.id === chosenVariants[0]);
      if (chosenVariants.length !== 1 || !variant?.active) {
        return {
          ok: false,
          status: 400,
          error: `Elegí una opción válida para ${product.name}.`,
        };
      }
    }
    const selectedList = (item.optionIds ?? []).filter((id) => !variantIds.has(id));
    const selectedIds = new Set(selectedList);
    const allOptions = product.modifierGroups.flatMap((pmg) => pmg.group.options);
    const validOptionIds = new Set(allOptions.map((o) => o.id));
    // Un adicional que el local desactivó (ej. se quedaron sin stock) no se
    // puede seleccionar aunque el id exista — si no, un cliente con el menú
    // en caché o un request armado a mano lo cuela en el pedido igual, con
    // precio y todo, contradiciendo que el local lo apagó.
    const activeOptionIds = new Set(allOptions.filter((o) => o.active).map((o) => o.id));
    for (const id of selectedIds) {
      if (!validOptionIds.has(id) || !activeOptionIds.has(id)) {
        return {
          ok: false,
          status: 400,
          error: `Adicional inválido para ${product.name}.`,
        };
      }
    }
    for (const pmg of product.modifierGroups) {
      if (!pmg.group.active) continue;
      // Cada elección cuenta; una misma opción repetida solo vale si el grupo lo
      // permite (si no, se rechaza: antes se cobraba dos veces sin contarse).
      const groupOptionIds = new Set(pmg.group.options.map((o) => o.id));
      const chosenInGroup = selectedList.filter((id) => groupOptionIds.has(id));
      if (!pmg.group.allowRepeat && new Set(chosenInGroup).size !== chosenInGroup.length) {
        return {
          ok: false,
          status: 400,
          error: `No se puede repetir una opción en "${pmg.group.name}" (${product.name}).`,
        };
      }
      const count = chosenInGroup.length;
      // Mínimo y máximo de ESTE producto (puede tener los suyos, distintos de
      // los del grupo).
      const min = effectiveMin(pmg);
      const max = effectiveMax(pmg);
      if (count < min || count > max) {
        return {
          ok: false,
          status: 400,
          error: `Selección inválida para "${pmg.group.name}" en ${product.name} (mínimo ${min}, máximo ${max}).`,
        };
      }
    }
  }

  function optionsFor(productId: string, optionIds?: string[]) {
    const product = productMap.get(productId)!;
    const allOptions = product.modifierGroups.flatMap((pmg) => pmg.group.options);
    return (optionIds ?? []).map((id) => allOptions.find((o) => o.id === id)!);
  }

  let itemsTotal = 0;
  const pricingLines: PricingLine[] = [];
  const create: Prisma.OrderItemUncheckedCreateWithoutOrderInput[] = items.map((item) => {
    const product = productMap.get(item.productId)!;
    // Con variantes, el precio de la elegida reemplaza al del producto (el
    // descuento del producto no aplica).
    const variant = product.variants.find((v) => (item.optionIds ?? []).includes(v.id));
    const unitPrice = variant ? variant.price : product.discountPrice ?? product.price;
    const chosenOptions = optionsFor(
      item.productId,
      (item.optionIds ?? []).filter((id) => id !== variant?.id)
    );
    const optionsPrice = chosenOptions.reduce((s, o) => s + o.price, 0);
    itemsTotal += (unitPrice + optionsPrice) * item.quantity;
    pricingLines.push({
      productId: product.id,
      categoryId: product.categoryId,
      quantity: item.quantity,
      unitPrice,
      optionsPricePerUnit: optionsPrice,
    });
    return {
      productId: product.id,
      productName: product.name,
      price: unitPrice,
      quantity: item.quantity,
      notes: item.notes,
      options: {
        create: [
          // La variante queda como una opción de precio 0 (el precio ya está en
          // `price`): así se ve en el ticket, la comanda y los mensajes.
          ...(variant ? [{ optionId: variant.id, name: variant.name, price: 0 }] : []),
          ...chosenOptions.map((o) => ({ optionId: o.id, name: o.title, price: o.price })),
        ],
      },
    };
  });

  return { ok: true, create, itemsTotal, pricingLines };
}

// --- Editar los ítems de un pedido existente (desde /comanda) ----------------

export const editOrderItemsSchema = z.object({
  // Nota del pedido. "" limpia la nota; undefined la deja como está.
  notes: z.string().max(200).optional(),
  lines: z
    .array(
      z.union([
        // Línea que ya estaba: se conserva el snapshot del ítem, solo cambia
        // la cantidad. Sirve aunque el producto ya no exista en el catálogo.
        z.object({
          keepItemId: z.string(),
          quantity: z.number().int().positive(),
        }),
        // Línea nueva/cambiada: se revalida y recalcula contra la base.
        z.object({
          productId: z.string(),
          quantity: z.number().int().positive(),
          notes: z.string().optional(),
          optionIds: z.array(z.string()).optional(),
        }),
      ])
    )
    .min(1, "El pedido no puede quedar sin ítems."),
});

export type EditOrderItemsInput = z.infer<typeof editOrderItemsSchema>;

// Estados en los que todavía tiene sentido editar el pedido (sigue en cocina).
const EDITABLE_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
];

export async function updateOrderItems(
  orderId: string,
  input: EditOrderItemsInput,
  tenantId: string,
  // Quién edita, para dejarlo en la auditoría (se registra en la misma transacción).
  actor?: Actor
): Promise<CreateOrderResult> {
  const existing = await prisma.order.findFirst({
    where: { id: orderId, tenantId },
    include: {
      items: { include: { options: true } },
      payment: true,
      couponRedemption: true,
      discountApplications: { select: { amount: true, kind: true } },
    },
  });
  if (!existing) {
    return { ok: false, status: 404, error: "El pedido no existe." };
  }
  if (!EDITABLE_STATUSES.includes(existing.status)) {
    return {
      ok: false,
      status: 409,
      error: "Este pedido ya no se puede editar.",
    };
  }

  let itemsTotal = 0;
  const create: Prisma.OrderItemUncheckedCreateWithoutOrderInput[] = [];
  const fresh: ItemInput[] = [];

  for (const line of input.lines) {
    if ("keepItemId" in line) {
      const item = existing.items.find((it) => it.id === line.keepItemId);
      if (!item) {
        return {
          ok: false,
          status: 400,
          error: "Un ítem del pedido cambió. Refrescá la comanda y probá de nuevo.",
        };
      }
      const optionsPrice = item.options.reduce((s, o) => s + o.price, 0);
      itemsTotal += (item.price + optionsPrice) * line.quantity;
      create.push({
        productId: item.productId ?? undefined,
        productName: item.productName,
        price: item.price,
        quantity: line.quantity,
        notes: item.notes ?? undefined,
        options: {
          create: item.options.map((o) => ({ optionId: o.optionId, name: o.name, price: o.price })),
        },
      });
    } else {
      fresh.push(line);
    }
  }

  if (fresh.length > 0) {
    const resolved = await resolveItems(fresh, existing.orderType, tenantId);
    if (!resolved.ok) return resolved;
    itemsTotal += resolved.itemsTotal;
    create.push(...resolved.create);
  }

  // Si el pedido tenía cupón y/o descuentos automáticos, esos montos ya
  // congelados se siguen restando tal cual — editar los ítems no reaplica
  // las reglas contra un total distinto. FREE_SHIPPING queda afuera de esta
  // cuenta porque ya está reflejado en `existing.deliveryFee` (no es un
  // descuento sobre el subtotal de productos). Se filtra por `a.kind`
  // (snapshot propio de la fila) y no por `a.discount?.kind` — la regla
  // original se puede borrar después (onDelete: SetNull en discountId), y
  // ahí `discount` pasa a null silenciosamente sin decir qué tipo era.
  const couponDiscountAmount = existing.couponRedemption?.discountAmount ?? 0;
  // El beneficio de fidelización también queda congelado, igual que el cupón.
  const rewardDiscountAmount = existing.loyaltyDiscount;
  const automaticDiscountAmount = existing.discountApplications
    .filter((a) => a.kind !== "FREE_SHIPPING")
    .reduce((s, a) => s + a.amount, 0);
  const total =
    Math.max(
      0,
      itemsTotal - couponDiscountAmount - rewardDiscountAmount - automaticDiscountAmount
    ) + existing.deliveryFee;

  const order = await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id: orderId },
      data: {
        total,
        ...(input.notes !== undefined
          ? { notes: input.notes.trim() || null }
          : {}),
        // Reemplaza todos los ítems: borra los actuales (cascada a sus
        // opciones) y crea el set nuevo.
        items: { deleteMany: {}, create },
      },
    });
    if (existing.loyaltyDiscount > 0) {
      // Lo que vendió el pedido con el beneficio sigue al total nuevo (productos).
      await tx.loyaltyReward.update({
        where: { usedOrderId: orderId },
        data: { saleAmount: Math.max(0, total - existing.deliveryFee) },
      });
    }
    if (existing.payment) {
      // El monto del pago sigue al total. El estado y el "paga con" quedan
      // como estaban (si ya estaba pagado, el local ajusta la diferencia).
      await tx.payment.update({
        where: { orderId },
        data: { amount: total },
      });
    }
    if (actor) {
      const summary = (rows: { productName: string; quantity: number }[]) =>
        rows.map((r) => `${r.quantity}× ${r.productName}`).join(", ");
      await recordAudit(tx, {
        tenantId,
        actor,
        action: "ORDER_ITEMS",
        entityType: "ORDER",
        entityId: orderId,
        entityLabel: `Pedido #${existing.number}`,
        before: { total: existing.total, items: summary(existing.items) },
        after: { total, items: summary(create as { productName: string; quantity: number }[]) },
      });
    }
    return tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: orderInclude,
    });
  });

  return { ok: true, order };
}

interface CreateOrderOptions {
  // El checkout público no puede tomar pedidos con el local cerrado o el canal
  // pausado; la carga manual del staff sí (está tomando el pedido de frente).
  enforceStoreStatus: boolean;
  // Igual criterio que enforceStoreStatus, pero para las zonas de envío: el
  // checkout público rechaza una dirección que cae fuera de todas las zonas
  // con polígono; la carga manual del staff nunca se bloquea por esto (si no
  // matchea ninguna zona, usa la tarifa plana del local sin protestar).
  enforceDeliveryZone: boolean;
  // Un pedido cargado por el staff ya está aceptado.
  initialStatus?: "PENDING" | "CONFIRMED";
  // Tenant dueño del pedido. Lo resuelve siempre el caller: la carga manual
  // admin desde la sesión, el checkout público desde el slug de la URL
  // (Fase 26b-3) — nunca se adivina acá adentro.
  tenantId: string;
}

export type DeliveryFeeResult =
  | { ok: true; fee: number; zoneName: string | null }
  | { ok: false; status: number; error: string };

// Resuelve qué tarifa de envío aplica según la dirección real del cliente:
//  - Sin zonas cargadas para el tenant: tarifa plana de siempre (Settings.deliveryFee).
//  - Con zonas: evalúa las activas en orden; una zona sin polígono matchea
//    cualquier punto (o la ausencia de coordenadas), una zona con polígono
//    solo matchea si el punto cae adentro. Gana la primera que matchea.
//  - Si ninguna matchea y `enforce` es true (checkout público), rechaza el
//    pedido. Si es false (carga manual del staff), cae a la tarifa plana.
export async function resolveDeliveryFee(
  tenantId: string,
  point: LatLng | null,
  flatFee: number,
  enforce: boolean
): Promise<DeliveryFeeResult> {
  const zones = await prisma.deliveryZone.findMany({
    where: { tenantId, enabled: true },
    orderBy: { order: "asc" },
  });
  if (zones.length === 0) {
    return { ok: true, fee: flatFee, zoneName: null };
  }

  for (const zone of zones) {
    const polygon = zone.polygon as unknown as LatLng[] | null;
    if (!polygon || (point && pointInPolygon(point, polygon))) {
      return { ok: true, fee: zone.fee, zoneName: zone.name };
    }
  }

  if (!enforce) {
    return { ok: true, fee: flatFee, zoneName: null };
  }
  return {
    ok: false,
    status: 409,
    error:
      "Tu dirección está fuera de nuestra zona de envío. Probá con retiro en el local.",
  };
}

export async function createOrder(
  body: CreateOrderInput,
  opts: CreateOrderOptions
): Promise<CreateOrderResult> {
  const tenantId = opts.tenantId;
  const settings = await prisma.settings.findUnique({ where: { tenantId } });

  if (opts.enforceStoreStatus && settings) {
    if (!settings.storeOpen) {
      return {
        ok: false,
        status: 409,
        error: "El local está cerrado en este momento. No se pueden tomar pedidos.",
      };
    }
    if (body.orderType === "DELIVERY" && !settings.deliveryEnabled) {
      return {
        ok: false,
        status: 409,
        error: "El envío a domicilio está pausado en este momento.",
      };
    }
    if (body.orderType === "PICKUP" && !settings.pickupEnabled) {
      return {
        ok: false,
        status: 409,
        error: "El retiro en el local está pausado en este momento.",
      };
    }
    // Efectivo, transferencia y Mercado Pago los puede apagar el local (o
    // faltarles el alias); el staff sí puede pasarlo por alto cargando el
    // pedido a mano desde /comanda (por eso van adentro de enforceStoreStatus).
    const available = paymentAvailability(settings);
    if (body.paymentMethod === "CASH" && !available.cash) {
      return {
        ok: false,
        status: 409,
        error: "Efectivo no está disponible como medio de pago en este momento.",
      };
    }
    if (body.paymentMethod === "BANK_TRANSFER" && !available.bankTransfer) {
      return {
        ok: false,
        status: 409,
        error: "La transferencia bancaria no está disponible en este momento.",
      };
    }
    if (body.paymentMethod === "MP" && !available.mp) {
      return {
        ok: false,
        status: 409,
        error: "Mercado Pago no está disponible en este momento. Elegí otro medio de pago.",
      };
    }
    // Si el local pidió ocultar lo que se agota, tampoco se aceptan pedidos con eso
    // (el cliente pudo cargar el carrito antes de que se acabara).
    if (settings.stockEnabled && settings.stockAutoHide) {
      const soldOut = await soldOutError(tenantId, body.items);
      if (soldOut) return { ok: false, status: 409, error: soldOut };
    }
  }

  const resolved = await resolveItems(body.items, body.orderType, tenantId);
  if (!resolved.ok) return resolved;

  // Descuentos automáticos (Directo/Combo/Método de pago/Envío gratis):
  // reglas activas del local, se aplican solas, sin que el cliente cargue
  // nada (a diferencia del cupón). Se calculan ANTES del cupón — el cupón
  // se aplica sobre lo que ya quedó del subtotal.
  let baseDeliveryFee = 0;
  let deliveryZoneName: string | null = null;
  if (body.orderType === "DELIVERY") {
    const point =
      body.deliveryLat != null && body.deliveryLng != null
        ? { lat: body.deliveryLat, lng: body.deliveryLng }
        : null;
    const zoneResult = await resolveDeliveryFee(
      tenantId,
      point,
      settings?.deliveryFee ?? 0,
      opts.enforceDeliveryZone
    );
    if (!zoneResult.ok) return zoneResult;
    baseDeliveryFee = zoneResult.fee;
    deliveryZoneName = zoneResult.zoneName;
  }
  // orderBy determinístico: si el admin deja dos reglas DIRECT (o
  // PAYMENT_METHOD) activas sobre el mismo producto/medio de pago, gana
  // siempre la más vieja — antes no había orden y dependía de cómo Postgres
  // devolviera las filas, pudiendo variar entre pedidos idénticos.
  const discountRules = await prisma.discount.findMany({
    where: { tenantId, active: true },
    orderBy: { createdAt: "asc" },
  });
  const automatic = priceAutomaticDiscounts(
    resolved.pricingLines,
    body.orderType,
    body.paymentMethod,
    baseDeliveryFee,
    discountRules
  );

  // Cupón opcional: se valida y se cotiza ANTES de tocar la base (cliente,
  // pedido) — si el código no sirve, no se crea nada. `discountAmount` sale
  // siempre de acá, nunca de lo que mande el cliente. Se cotiza contra el
  // subtotal YA con los descuentos automáticos aplicados.
  let couponPricing: Awaited<ReturnType<typeof priceCoupon>> | null = null;
  if (body.couponCode) {
    couponPricing = await priceCoupon(
      body.couponCode,
      body.customerPhone,
      automatic.itemsTotal,
      tenantId
    );
    if (!couponPricing.ok) return couponPricing;
  }
  const couponDiscountAmount = couponPricing?.ok ? couponPricing.discountAmount : 0;

  // Beneficio de Fidelización (opcional): se identifica al cliente con teléfono +
  // email, se valida y se cotiza contra el subtotal ya con los descuentos
  // automáticos. Nunca se confía en un monto que mande el cliente. El 403 le
  // avisa a la ruta pública que el email no coincidió (para frenar los intentos).
  // El email se compara con el que YA estaba guardado (todavía no se actualizó).
  let rewardPricing: Extract<Awaited<ReturnType<typeof priceReward>>, { ok: true }> | null = null;
  let rewardCustomerId: string | null = null;
  if (body.loyaltyRewardId) {
    if (body.couponCode) {
      return {
        ok: false,
        status: 400,
        error: "No podés usar un cupón y un beneficio de fidelización en el mismo pedido.",
      };
    }
    const identified = await findCustomerByPhoneAndEmail(
      tenantId,
      body.customerPhone,
      body.customerEmail ?? ""
    );
    if (!identified) {
      return { ok: false, status: 403, error: IDENTITY_MISMATCH_MESSAGE };
    }
    const priced = await priceReward(
      tenantId,
      identified.id,
      body.loyaltyRewardId,
      automatic.itemsTotal
    );
    if (!priced.ok) return priced;
    rewardPricing = priced;
    rewardCustomerId = identified.id;
  }
  const rewardDiscountAmount = rewardPricing?.discountAmount ?? 0;

  const deliveryFee = automatic.deliveryFee;
  const total =
    Math.max(0, automatic.itemsTotal - couponDiscountAmount - rewardDiscountAmount) + deliveryFee;

  // Cliente: se deduplica por teléfono normalizado. Si el pedido no trae un
  // teléfono normalizable (algunas cargas manuales del staff), no se asocia a
  // ningún cliente. El nombre se refresca al más reciente. El email se guarda una
  // sola vez y NO se pisa: con el teléfono es lo que identifica al cliente en
  // Fidelización, y si cualquier pedido pudiera cambiarlo, alguien con solo el
  // teléfono de otra persona podría quedarse con sus beneficios. Si el cliente
  // cambió de email, el local se lo corrige desde su ficha.
  const phoneKey = normalizeArPhone(body.customerPhone);
  let customerId: string | undefined;
  if (phoneKey) {
    const customer = await prisma.customer.upsert({
      where: { tenantId_phone: { tenantId, phone: phoneKey } },
      create: {
        phone: phoneKey,
        firstName: body.customerFirstName,
        lastName: body.customerLastName,
        email: body.customerEmail,
        tenantId,
      },
      update: {
        firstName: body.customerFirstName,
        lastName: body.customerLastName,
      },
      select: { id: true },
    });
    customerId = customer.id;
    if (body.customerEmail) {
      await prisma.customer.updateMany({
        where: { id: customer.id, tenantId, OR: [{ email: null }, { email: "" }] },
        data: { email: body.customerEmail },
      });
    }
  }

  let order: OrderWithRelations;
  try {
  order = await prisma.$transaction(async (tx) => {
    // Número propio de este local, que arranca en 1 cada mes.
    const { number, period } = await nextOrderNumber(tx, tenantId);
    const created = await tx.order.create({
      data: {
        number,
        numberPeriod: period,
        orderType: body.orderType,
        ...(customerId ? { customerId } : {}),
        customerFirstName: body.customerFirstName,
        customerLastName: body.customerLastName,
        customerPhone: body.customerPhone,
        customerEmail: body.customerEmail,
        deliveryAddress:
          body.orderType === "DELIVERY" ? body.deliveryAddress : null,
        deliveryZoneName:
          body.orderType === "DELIVERY" ? deliveryZoneName : null,
        deliveryFee,
        total,
        // Beneficio de fidelización usado (si hubo): se copia para mostrarlo sin joins.
        loyaltyDiscount: rewardDiscountAmount,
        loyaltyProgramName: rewardPricing?.reward.programName ?? null,
        status: opts.initialStatus ?? "PENDING",
        notes: body.notes,
        tenantId,
        items: { create: resolved.create },
        payment: {
          create: {
            provider: body.paymentMethod,
            amount: total,
            changeFor: body.changeFor,
          },
        },
      },
    });

    if (couponPricing?.ok) {
      await tx.couponRedemption.create({
        data: {
          couponId: couponPricing.coupon.id,
          customerPhone: couponPricing.phoneKey,
          orderId: created.id,
          discountAmount: couponPricing.discountAmount,
        },
      });
    }

    if (rewardPricing && rewardCustomerId) {
      await consumeReward(tx, {
        tenantId,
        rewardId: rewardPricing.reward.id,
        customerId: rewardCustomerId,
        orderId: created.id,
        discountAmount: rewardPricing.discountAmount,
        // Lo que vendió el pedido en productos, ya con el descuento.
        saleAmount: Math.max(0, total - deliveryFee),
      });
    }

    if (automatic.applications.length > 0) {
      await tx.discountApplication.createMany({
        data: automatic.applications.map((a) => ({
          orderId: created.id,
          discountId: a.discountId,
          kind: a.kind,
          title: a.title,
          amount: a.amount,
        })),
      });
    }

    return tx.order.findUniqueOrThrow({
      where: { id: created.id },
      include: orderInclude,
    });
    // Más holgado que los 5 s por defecto: un pedido hace varias escrituras y
    // un momento lento de la base no debe tumbar el pedido de un cliente.
  }, { maxWait: 10_000, timeout: 20_000 });
  } catch (err) {
    // Otro pedido se quedó con el mismo beneficio en el mismo instante: este no se
    // crea (la transacción se deshace entera, incluido el número de pedido).
    if (err instanceof RewardUnavailableError) {
      return { ok: false, status: 409, error: "Ese beneficio ya no está disponible." };
    }
    throw err;
  }

  return { ok: true, order };
}
