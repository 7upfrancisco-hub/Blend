// Registro de auditoría: tipos y textos compartidos entre el servidor (que escribe) y la
// pantalla del gerente (que lo lee). Sin Prisma, para que se pueda importar desde el cliente.

export type AuditAction =
  | "ORDER_CREATED"
  | "ORDER_STATUS"
  | "ORDER_PAID"
  | "ORDER_CANCELLED"
  | "ORDER_DRIVER"
  | "ORDER_DELAY"
  | "ORDER_ITEMS"
  | "USER_CREATED"
  | "USER_NAME"
  | "USER_ROLE"
  | "USER_ACTIVE"
  | "USER_PASSWORD"
  | "SETTINGS_CHANGED"
  | "INVOICE_ISSUED"
  | "CREDIT_NOTE_ISSUED"
  | "FISCAL_PROFILE_CHANGED"
  | "PRODUCT_AVAILABILITY"
  | "OPTION_AVAILABILITY";

export type AuditEntityType = "ORDER" | "USER" | "SETTINGS" | "MENU";

export const ENTITY_TYPE_LABELS: Record<AuditEntityType, string> = {
  ORDER: "Pedidos",
  USER: "Usuarios",
  SETTINGS: "Configuración",
  MENU: "Menú",
};

export interface AuditEntryDTO {
  id: string;
  createdAt: string;
  actorUsername: string;
  // Nombre de la persona si el usuario todavía existe; si no, el login.
  actorName: string;
  actorRole: "MANAGER" | "KITCHEN" | null;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo",
  DELIVERED: "Entregado",
  CANCELLED: "Cancelado",
};

const PROVIDER_NAMES: Record<string, string> = { CASH: "Efectivo", MP: "Mercado Pago", BANK_TRANSFER: "Transferencia" };

const ROLE_NAMES: Record<string, string> = { MANAGER: "Gerente", KITCHEN: "Cocina" };

const SETTINGS_LABELS: Record<string, string> = {
  storeOpen: "Local abierto",
  deliveryEnabled: "Delivery",
  pickupEnabled: "Takeaway",
  prepTimeDeliveryMinutes: "Demora delivery (min)",
  prepTimePickupMinutes: "Demora takeaway (min)",
  deliveryFee: "Costo de envío",
  dayCutoffMinutes: "Inicio de la jornada (min)",
  storeName: "Nombre del local",
  storePhone: "Teléfono",
  storeAddress: "Dirección",
  bankAlias: "Alias bancario",
  mpEnabled: "Mercado Pago",
  cashEnabled: "Efectivo",
  bankTransferEnabled: "Transferencia",
};

function show(v: unknown): string {
  if (v === true) return "sí";
  if (v === false) return "no";
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

// Texto legible de un registro: un título corto y, si hay, un detalle con los valores.
export function describeAudit(
  e: Pick<AuditEntryDTO, "action" | "entityLabel" | "before" | "after" | "reason">
): { title: string; detail: string | null } {
  const label = e.entityLabel ?? "";
  const b = obj(e.before);
  const a = obj(e.after);
  switch (e.action as AuditAction) {
    case "ORDER_CREATED":
      return { title: `Cargó el ${label}`, detail: a.total !== undefined ? `Total $${show(a.total)}` : null };
    case "ORDER_STATUS":
      return {
        title: `Cambió el estado del ${label}`,
        detail: `${STATUS_LABELS[String(b.status)] ?? show(b.status)} → ${STATUS_LABELS[String(a.status)] ?? show(a.status)}`,
      };
    case "ORDER_PAID":
      return {
        title: `Registró el cobro del ${label}`,
        detail: a.amount !== undefined ? `$${show(a.amount)} · ${PROVIDER_NAMES[String(a.provider)] ?? show(a.provider)}` : null,
      };
    case "ORDER_CANCELLED":
      return { title: `Canceló el ${label}`, detail: e.reason ? `Motivo: ${e.reason}` : null };
    case "ORDER_DRIVER":
      return { title: `Cambió el repartidor del ${label}`, detail: `${show(b.driver)} → ${show(a.driver)}` };
    case "ORDER_DELAY":
      return {
        title: `Cambió la demora del ${label}`,
        detail: `${show(b.extraDelayMinutes)} → ${show(a.extraDelayMinutes)} min`,
      };
    case "ORDER_ITEMS":
      return {
        title: `Editó los productos del ${label}`,
        detail: `Total $${show(b.total)} → $${show(a.total)}${a.items !== undefined ? ` · ${show(a.items)}` : ""}`,
      };
    case "USER_CREATED":
      return {
        title: `Creó el usuario ${label}`,
        detail: a.role ? `Rol: ${ROLE_NAMES[String(a.role)] ?? show(a.role)}` : null,
      };
    case "USER_NAME":
      return { title: `Cambió el nombre de ${label}`, detail: `${show(b.name)} → ${show(a.name)}` };
    case "USER_ROLE":
      return {
        title: `Cambió el rol de ${label}`,
        detail: `${ROLE_NAMES[String(b.role)] ?? show(b.role)} → ${ROLE_NAMES[String(a.role)] ?? show(a.role)}`,
      };
    case "USER_ACTIVE":
      return { title: a.active ? `Reactivó a ${label}` : `Desactivó a ${label}`, detail: null };
    case "USER_PASSWORD":
      return { title: `Cambió la contraseña de ${label}`, detail: null };
    case "PRODUCT_AVAILABILITY":
    case "OPTION_AVAILABILITY":
      return { title: a.available ? `Reactivó ${label}` : `Marcó agotado ${label}`, detail: null };
    case "INVOICE_ISSUED":
    case "CREDIT_NOTE_ISSUED":
      return {
        title: `${e.action === "INVOICE_ISSUED" ? "Emitió la factura" : "Emitió la nota de crédito"} del ${label}`,
        detail: `${show(a.voucher)} · $${show(a.total)} · CAE ${show(a.cae)}${a.mode === "TEST" ? " · PRUEBA" : ""}`,
      };
    case "FISCAL_PROFILE_CHANGED": {
      const FISCAL_LABELS: Record<string, string> = {
        cuit: "CUIT",
        legalName: "Razón social",
        pointOfSale: "Punto de venta",
        businessAddress: "Domicilio",
        activityStartDate: "Inicio de actividades",
        grossIncomeNumber: "Ingresos Brutos",
        mode: "Entorno",
      };
      const changed = Object.keys(FISCAL_LABELS).filter((k) => show(b[k]) !== show(a[k]));
      return {
        title: "Cambió los datos fiscales",
        detail: changed.map((k) => `${FISCAL_LABELS[k]}: ${show(b[k])} → ${show(a[k])}`).join(" · ") || null,
      };
    }
    case "SETTINGS_CHANGED": {
      const keys = Object.keys(a);
      return {
        title: "Cambió la configuración del local",
        detail:
          keys.map((k) => `${SETTINGS_LABELS[k] ?? k}: ${show(b[k])} → ${show(a[k])}`).join(" · ") || null,
      };
    }
    default:
      return { title: e.action, detail: null };
  }
}
