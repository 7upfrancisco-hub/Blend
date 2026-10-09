import type { OrderWithRelations } from "@/lib/orders";
import type { PublicOrderDTO } from "@/types";

// Arma lo que se le muestra al cliente final de un pedido. Se copia campo por
// campo a propósito (en vez de "sacar los que no van"): un campo nuevo en la
// base nunca se filtra a un endpoint público por descuido. Server-only.
export function toPublicOrder(order: OrderWithRelations): PublicOrderDTO {
  return {
    id: order.id,
    number: order.number,
    orderType: order.orderType,
    deliveryAddress: order.deliveryAddress,
    deliveryFee: order.deliveryFee,
    total: order.total,
    status: order.status,
    extraDelayMinutes: order.extraDelayMinutes,
    items: order.items.map((i) => ({
      id: i.id,
      productName: i.productName,
      price: i.price,
      quantity: i.quantity,
      notes: i.notes,
      options: i.options.map((o) => ({ id: o.id, name: o.name, price: o.price })),
    })),
    payment: order.payment
      ? {
          provider: order.payment.provider,
          status: order.payment.status,
          amount: order.payment.amount,
          changeFor: order.payment.changeFor,
        }
      : null,
    couponRedemption: order.couponRedemption
      ? {
          discountAmount: order.couponRedemption.discountAmount,
          coupon: { code: order.couponRedemption.coupon.code },
        }
      : null,
    discountApplications: order.discountApplications.map((d) => ({
      title: d.title,
      amount: d.amount,
    })),
    loyaltyReward:
      order.loyaltyDiscount > 0
        ? { discountAmount: order.loyaltyDiscount, programName: order.loyaltyProgramName ?? "" }
        : null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}
