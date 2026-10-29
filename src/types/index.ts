export type OrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "IN_PROGRESS"
  | "READY"
  | "DELIVERED"
  | "CANCELLED";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo",
  DELIVERED: "Entregado",
  CANCELLED: "Cancelado",
};

export const ORDER_STATUS_FLOW: OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "DELIVERED",
];

export type OrderType = "PICKUP" | "DELIVERY";

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  PICKUP: "Retiro en el local",
  DELIVERY: "Envío a domicilio",
};

export type PaymentProvider = "CASH" | "MP" | "BANK_TRANSFER";

export const PAYMENT_PROVIDER_LABELS: Record<PaymentProvider, string> = {
  CASH: "Efectivo",
  MP: "Mercado Pago",
  BANK_TRANSFER: "Transferencia bancaria",
};

export type PaymentStatus = "PENDING" | "CONFIRMED" | "FAILED";

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Pagado",
  FAILED: "Fallido",
};

export type ModifierType = "SINGLE" | "MULTIPLE" | "REMOVE";

export interface ModifierOptionDTO {
  id: string;
  title: string;
  price: number;
  active: boolean;
}

export interface ModifierGroupDTO {
  id: string;
  name: string;
  type: ModifierType;
  // Dentro de un producto, min y max son los EFECTIVOS de ese producto (los
  // propios si los tiene, si no los del grupo).
  min: number;
  max: number;
  // Solo en los grupos que vienen de un producto: los valores propios de ese
  // producto (null = usa los del grupo). Los lee el formulario del producto.
  minOverride?: number | null;
  maxOverride?: number | null;
  // El cliente puede elegir la misma opción más de una vez.
  allowRepeat?: boolean;
  active: boolean;
  options: ModifierOptionDTO[];
}

export interface CartLineOption {
  optionId: string;
  name: string;
  price: number;
}

export interface CartLine {
  productId: string;
  categoryId?: string;
  name: string;
  price: number;
  quantity: number;
  notes?: string;
  options?: CartLineOption[];
}

// Variante de precio de un producto (Simple / Doble / Triple): el cliente elige
// una y su precio reemplaza al del producto.
export interface ProductVariantDTO {
  id: string;
  name: string;
  price: number;
  active: boolean;
}

// Precio "desde" de un producto: el de la variante más barata si tiene variantes.
export function productFromPrice(product: {
  price: number;
  variants?: { price: number; active: boolean }[];
}): { price: number; hasVariants: boolean } {
  const prices = (product.variants ?? []).filter((v) => v.active).map((v) => v.price);
  return prices.length > 0
    ? { price: Math.min(...prices), hasVariants: true }
    : { price: product.price, hasVariants: false };
}

export interface ProductDTO {
  id: string;
  name: string;
  description: string | null;
  price: number;
  discountPrice: number | null;
  imageUrl: string | null;
  available: boolean;
  availableDelivery: boolean;
  availablePickup: boolean;
  categoryId: string;
  modifierGroups: ModifierGroupDTO[];
  // Opcional: respuestas viejas (carta en caché) no lo traen.
  variants?: ProductVariantDTO[];
  variantLabel?: string | null;
}

export interface CategoryDTO {
  id: string;
  name: string;
  order: number;
  products: ProductDTO[];
}

export interface OrderItemOptionDTO {
  id: string;
  name: string;
  price: number;
}

export interface OrderItemDTO {
  id: string;
  productId: string | null;
  productName: string;
  price: number;
  quantity: number;
  notes: string | null;
  options: OrderItemOptionDTO[];
}

export interface PaymentDTO {
  id: string;
  provider: PaymentProvider;
  status: PaymentStatus;
  amount: number;
  changeFor: number | null;
  providerRef: string | null;
}

export type CouponDiscountType = "PERCENT" | "FIXED";

export const COUPON_DISCOUNT_TYPE_LABELS: Record<CouponDiscountType, string> = {
  PERCENT: "Porcentaje",
  FIXED: "Monto fijo",
};

// `redemptionsCount`/`totalDiscounted` se calculan en el server a partir de
// `CouponRedemption` (todavía no hay nada que las genere — Fase 28b crea
// redemptions al aplicar el cupón en el checkout). `status` también se
// calcula en el server: no es un campo propio de Coupon.
export type CouponStatus = "ACTIVE" | "INACTIVE" | "EXPIRED" | "EXHAUSTED";

export const COUPON_STATUS_LABELS: Record<CouponStatus, string> = {
  ACTIVE: "Activo",
  INACTIVE: "Inactivo",
  EXPIRED: "Expirado",
  EXHAUSTED: "Presupuesto agotado",
};

export interface CouponDTO {
  id: string;
  code: string;
  discountType: CouponDiscountType;
  discountValue: number;
  budgetCap: number | null;
  active: boolean;
  expiresAt: string | null;
  redemptionsCount: number;
  totalDiscounted: number;
  status: CouponStatus;
  createdAt: string;
}

export type DiscountKind = "DIRECT" | "COMBO" | "PAYMENT_METHOD" | "FREE_SHIPPING";

export const DISCOUNT_KIND_LABELS: Record<DiscountKind, string> = {
  DIRECT: "Directo",
  COMBO: "2x1 / Combo",
  PAYMENT_METHOD: "Método de pago",
  FREE_SHIPPING: "Envío gratis",
};

export type DiscountValueType = "PERCENT" | "FIXED";

export type DiscountTarget = "PRODUCT" | "CATEGORY";

export interface DiscountDTO {
  id: string;
  kind: DiscountKind;
  title: string;
  active: boolean;
  target: DiscountTarget | null;
  productId: string | null;
  product: { id: string; name: string } | null;
  categoryId: string | null;
  category: { id: string; name: string } | null;
  valueType: DiscountValueType | null;
  value: number | null;
  triggerProductId: string | null;
  triggerProduct: { id: string; name: string } | null;
  rewardProductId: string | null;
  rewardProduct: { id: string; name: string } | null;
  paymentProvider: PaymentProvider | null;
  createdAt: string;
}

export interface DriverDTO {
  id: string;
  name: string;
  phone: string;
  vehicle: string | null;
  licensePlate: string | null;
  documentId: string | null;
  address: string | null;
  notes: string | null;
  active: boolean;
}

// Versión reducida que viaja dentro de un pedido.
export interface OrderDriverDTO {
  id: string;
  name: string;
  phone: string;
}

export interface OrderDTO {
  id: string;
  number: number;
  orderType: OrderType;
  customerFirstName: string;
  customerLastName: string;
  customerPhone: string;
  customerEmail: string | null;
  deliveryAddress: string | null;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  extraDelayMinutes: number;
  // Stock: cuándo descontó los insumos / cuándo se devolvieron (null = no).
  stockAppliedAt?: string | null;
  stockReversedAt?: string | null;
  notes: string | null;
  // Motivo de cancelación que carga el local (solo si status === "CANCELLED").
  // Interno: no viaja en el endpoint público /api/orders/[id].
  cancelReason: string | null;
  items: OrderItemDTO[];
  payment: PaymentDTO | null;
  driverId: string | null;
  driver: OrderDriverDTO | null;
  couponRedemption: { discountAmount: number; coupon: { code: string } } | null;
  discountApplications: { discountId: string | null; title: string; amount: number }[];
  // Fidelización: beneficio usado en este pedido y si el pedido ya sumó progreso
  // (y si esa suma se anuló).
  loyaltyDiscount?: number;
  loyaltyProgramName?: string | null;
  loyaltyAppliedAt?: string | null;
  loyaltyReversedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

// Lo que ve el cliente final en el seguimiento de su pedido (/api/orders/[id] y
// la respuesta de crear un pedido). Lista explícita de campos: nada del cliente
// (teléfono, mail, nombre), del repartidor, de la pasarela de pago (providerRef,
// rawPayload) ni ids internos (local, cliente) sale por un endpoint público.
export interface PublicOrderDTO {
  id: string;
  number: number;
  orderType: OrderType;
  deliveryAddress: string | null;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  extraDelayMinutes: number;
  items: {
    id: string;
    productName: string;
    price: number;
    quantity: number;
    notes: string | null;
    options: OrderItemOptionDTO[];
  }[];
  payment: {
    provider: PaymentProvider;
    status: PaymentStatus;
    amount: number;
    changeFor: number | null;
  } | null;
  couponRedemption: { discountAmount: number; coupon: { code: string } } | null;
  discountApplications: { title: string; amount: number }[];
  // Beneficio de Fidelización usado en el pedido.
  loyaltyReward: { discountAmount: number; programName: string } | null;
  createdAt: string;
  updatedAt: string;
}

// Cliente de la base (deduplicado por teléfono). Las métricas (ordersCount /
// totalSpent) cuentan solo pedidos facturables: CONFIRMED/IN_PROGRESS/READY/
// DELIVERED — sin pendientes de aceptar ni cancelados.
export interface CustomerDTO {
  id: string;
  phone: string;
  firstName: string;
  lastName: string;
  email: string | null;
  ordersCount: number;
  totalSpent: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  createdAt: string;
}

export interface CustomerDetailDTO extends CustomerDTO {
  // Direcciones de envío usadas por el cliente, de la más reciente a la más vieja.
  addresses: string[];
  // Historial completo de pedidos del cliente (incluye cancelados), más nuevo primero.
  orders: OrderDTO[];
}

// Resultado del intento de aviso por WhatsApp al confirmar un pedido. Lo
// devuelve PATCH /api/admin/orders/[id] junto con el pedido actualizado.
export type WhatsAppSendResult =
  | { status: "sent"; to: string; id?: string }
  | { status: "mock"; to: string; body: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(value);
}
