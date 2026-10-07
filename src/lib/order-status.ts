import { ORDER_STATUS_FLOW, ORDER_STATUS_LABELS, type OrderStatus } from "@/types";

// Cambios de estado permitidos de un pedido. El flujo de cocina solo avanza
// (Pendiente → Confirmado → En preparación → Listo → Entregado) y se puede
// cancelar mientras siga activo. Entregado y Cancelado son finales: un pedido
// no se reabre (sino se re-enviarían avisos, se desordenarían las métricas y
// la facturación, y un cupón liberado volvería a quedar usado).
export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true; // repetir el mismo estado no cambia nada
  if (from === "DELIVERED" || from === "CANCELLED") return false;
  if (to === "CANCELLED") return true;
  return ORDER_STATUS_FLOW.indexOf(to) > ORDER_STATUS_FLOW.indexOf(from);
}

export function transitionError(from: OrderStatus, to: OrderStatus): string {
  if (from === "DELIVERED" || from === "CANCELLED") {
    return `Este pedido ya está ${ORDER_STATUS_LABELS[from].toLowerCase()} y no se puede modificar.`;
  }
  return `No se puede pasar el pedido de "${ORDER_STATUS_LABELS[from]}" a "${ORDER_STATUS_LABELS[to]}".`;
}
