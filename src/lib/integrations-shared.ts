import { periodLabel } from "@/lib/billing-shared";

// Tipos y textos de las integraciones pagas (Fase 34) que usan los dos paneles —
// el de super-admin y el del local. Sin imports de server: se usa desde el cliente.

// Cada integración está atada a código: la `key` identifica la función que se
// enciende. El nombre, la descripción y el precio los edita el super-admin; acá
// quedan los valores con los que arranca el catálogo.
export const INTEGRATION_DEFAULTS = {
  loyalty: {
    visible: true,
    name: "Fidelización de clientes",
    description:
      "Programas de compras o de monto acumulado que premian a tus clientes con descuentos, de forma automática. Cada cliente ve su progreso y usa el beneficio desde la carta.",
  },
  intelligence: {
    // Arranca oculta del catálogo de los locales: Blend le pone precio y la muestra
    // cuando quiera (igual se puede activar a un local puntual desde el super-admin).
    visible: false,
    name: "Blend Intelligence",
    description:
      "Blend interpreta tus ventas, recetas, stock y costos y te dice qué está pasando: alertas de stock y de costos, qué conviene comprar, qué productos dejan margen y qué días y horarios venden más. Son estimaciones basadas en tu historial; no cambia precios ni compra nada por su cuenta.",
  },
  marketing: {
    // Arranca oculta del catálogo, igual que Intelligence: Blend le pone precio y la
    // muestra cuando quiera (se puede activar a un local puntual desde el super-admin).
    visible: false,
    name: "Blend Marketing",
    description:
      "Convertí tus clientes y pedidos en acciones comerciales medibles: armá audiencias (por ejemplo, quienes dejaron de comprar), creá campañas con cupones y mirá cuántos clientes volvieron y cuánto vendiste. Solo se contacta a clientes que aceptaron recibir promociones.",
  },
  surprise: {
    // Arranca oculta del catálogo: es una extensión de Fidelización (necesita que esté activa) y
    // un premio al azar atado a una compra puede requerir autorización según la provincia. Blend
    // la activa a un local puntual desde el super-admin cuando corresponda.
    visible: false,
    name: "Blend Sorpresa",
    description:
      "Premios sorpresa para tus clientes, dentro de Fidelización: elegís cuándo regalar (cada cierta cantidad de pedidos o por probabilidad), qué regalar y con qué condiciones. El pedido ganador recibe un premio que usa en su próxima compra.",
  },
  club: {
    // Arranca oculta del catálogo: Blend le pone precio y la muestra cuando quiera (se puede
    // activar a un local puntual desde el super-admin). Es una extensión de Fidelización: sin
    // Fidelización activa, el Club no se muestra.
    visible: false,
    name: "Club de clientes",
    description:
      "Una página propia de tu marca, dentro de tu carta: tu historia y tus fotos, y para cada cliente sus coins, sus premios y sus compras, con un botón para usar el premio en el próximo pedido. Necesita Fidelización activa.",
  },
  arca: {
    // Arranca oculta del catálogo: Blend le pone precio y la muestra cuando quiera. Para
    // usarla el local tiene que delegarle a Blend el servicio de factura electrónica en ARCA,
    // así que se activa a un local puntual desde el super-admin una vez hecho ese paso.
    visible: false,
    name: "Factura electrónica (ARCA)",
    description:
      "Emití facturas electrónicas con CAE desde cada pedido y entregá el ticket con el QR oficial de ARCA, sin salir de Blend. Por ahora para Monotributo (Factura C), con nota de crédito para anular.",
  },
} as const;

export type IntegrationKey = keyof typeof INTEGRATION_DEFAULTS;

export const INTEGRATION_KEYS = Object.keys(INTEGRATION_DEFAULTS) as IntegrationKey[];

export function isIntegrationKey(key: string): key is IntegrationKey {
  return (INTEGRATION_KEYS as string[]).includes(key);
}

export type IntegrationStatus = "REQUESTED" | "ACTIVE" | "INACTIVE";

// Un ítem del catálogo, tal como lo edita el super-admin.
export interface CatalogItemDTO {
  key: IntegrationKey;
  name: string;
  description: string;
  price: number;
  visible: boolean;
}

// Estado de una integración en un local. NONE = nunca la pidió.
export type TenantIntegrationStatus = IntegrationStatus | "NONE";

// Una integración vista desde el super-admin, en la ficha de un local.
export interface TenantIntegrationDTO extends CatalogItemDTO {
  status: TenantIntegrationStatus;
  requestedAt: string | null;
  activeFrom: string | null;
  activeUntil: string | null;
  // Primer mes que se cobra (ISO, día 1 00:00 de Argentina) y precio propio.
  billingStartsAt: string | null;
  priceOverride: number | null;
  // Precio que se le cobra a este local (el propio, o el del catálogo).
  price: number;
  catalogPrice: number;
}

// Una integración vista desde el panel del local.
export interface MyIntegrationDTO {
  key: IntegrationKey;
  name: string;
  description: string;
  price: number;
  status: TenantIntegrationStatus;
  requestedAt: string | null;
  activeFrom: string | null;
  // Estado de cobro cuando está activa: en prueba gratuita (hasta el día
  // anterior a `billingStartsAt`) o facturando desde ese mes.
  billingStartsAt: string | null;
  inTrial: boolean;
}

export interface MyIntegrationsDTO {
  // El local tiene facturación con Blend (si no, la integración no se factura).
  billingActive: boolean;
  items: MyIntegrationDTO[];
}

// Solicitud pendiente, para el super-admin.
export interface IntegrationRequestDTO {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  key: IntegrationKey;
  name: string;
  requestedAt: string | null;
}

export const INTEGRATION_STATUS_LABELS: Record<TenantIntegrationStatus, string> = {
  NONE: "No contratada",
  REQUESTED: "Solicitada",
  ACTIVE: "Activa",
  INACTIVE: "Dada de baja",
};

// --- Fechas de cobro en texto (horario de Argentina) --------------------------

function arMonth(iso: string): string {
  return new Date(iso)
    .toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
    .slice(0, 7);
}

// "2026-11-01T03:00:00Z" -> "Noviembre 2026" (el mes desde el que se cobra).
export function billingFromLabel(billingStartsAt: string): string {
  return periodLabel(arMonth(billingStartsAt));
}

// Último mes gratis de una prueba: el anterior al primero que se cobra.
export function trialUntilLabel(billingStartsAt: string): string {
  return periodLabel(arMonth(new Date(new Date(billingStartsAt).getTime() - 1).toISOString()));
}
