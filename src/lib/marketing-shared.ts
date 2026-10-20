// Tipos y textos de Blend Marketing (integración paga "marketing"). Sin imports de
// server: se usa desde la pantalla del local y desde la carta.

export type MarketingTab = "resumen" | "audiencias" | "campanas" | "plantillas" | "canales";

export const TAB_LABELS: Record<MarketingTab, string> = {
  resumen: "Resumen",
  audiencias: "Audiencias",
  campanas: "Campañas",
  plantillas: "Plantillas",
  canales: "Canales y consentimiento",
};

// Canales por los que una campaña podría llegar al cliente. "available" = anda hoy;
// "pending" = todavía no hay integración de envío conectada (no se simula ningún envío).
export type ChannelStatus = "available" | "pending";

export interface ChannelInfo {
  key: "carta" | "email" | "whatsapp" | "push";
  name: string;
  status: ChannelStatus;
  // Canal que está en desarrollo y se va a habilitar: se muestra como "Próximamente".
  comingSoon?: boolean;
  detail: string;
}

export const CHANNELS: ChannelInfo[] = [
  {
    key: "carta",
    name: "Mensajes dentro de la carta",
    status: "available",
    detail:
      "Los banners de tu carta se ven al entrar, sin enviar nada afuera. Se cargan en Personalización.",
  },
  {
    key: "email",
    name: "Email",
    status: "pending",
    comingSoon: true,
    detail:
      "Próximamente: el envío de mails está en desarrollo. Mientras tanto ya podés armar audiencias y campañas, y el consentimiento de cada cliente se va registrando.",
  },
  {
    key: "whatsapp",
    name: "WhatsApp",
    status: "pending",
    detail:
      "Pendiente de conexión: requiere la integración oficial de Meta, plantillas aprobadas y un costo por mensaje.",
  },
  {
    key: "push",
    name: "Notificaciones push",
    status: "pending",
    detail:
      "Pendiente: hoy el cliente solo se suscribe para seguir un pedido puntual, no para recibir promociones.",
  },
];

// Por qué una campaña por este canal todavía no se puede enviar. El email está en desarrollo (se
// habilita cuando Blend lo conecte); WhatsApp no tiene integración.
export function channelUnavailableText(channel: "EMAIL" | "WHATSAPP"): string {
  return channel === "EMAIL"
    ? "El envío de mails está en desarrollo (próximamente)"
    : "WhatsApp todavía no está conectado";
}

// --- Consentimiento ------------------------------------------------------------

// Canales para los que se puede registrar consentimiento (mismos valores que el enum
// MarketingChannel de la base).
export type ConsentChannel = "EMAIL" | "WHATSAPP";
export type ConsentStatus = "GRANTED" | "REVOKED";
export type ConsentSource = "CHECKOUT" | "MANUAL" | "UNSUBSCRIBE" | "COMPLAINT";

export const CONSENT_CHANNELS: ConsentChannel[] = ["EMAIL", "WHATSAPP"];

export const CONSENT_CHANNEL_LABELS: Record<ConsentChannel, string> = {
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
};

export const CONSENT_SOURCE_LABELS: Record<ConsentSource, string> = {
  CHECKOUT: "Casilla al hacer un pedido",
  MANUAL: "Registrado por el local",
  UNSUBSCRIBE: "Pidió la baja desde el mail",
  COMPLAINT: "Marcó un mail como spam",
};

// Versión del texto de la casilla de la carta: queda anotada como prueba de qué leyó el
// cliente. Si se cambia el texto, se sube la versión.
export const CHECKOUT_CONSENT_VERSION = "v1";

export function checkoutConsentLabel(storeName: string): string {
  return `Quiero recibir promociones y novedades de ${storeName} por email.`;
}

export interface ConsentDTO {
  channel: ConsentChannel;
  status: ConsentStatus;
  source: ConsentSource;
  evidence: string | null;
  changedAt: string;
}

export interface ConsentEventDTO extends ConsentDTO {
  id: string;
  actor: string | null;
}

// Estado de consentimiento de un cliente (ficha del cliente). Sin fila = nunca dio su
// consentimiento: no se le puede mandar promociones.
export interface CustomerConsentDTO {
  consents: ConsentDTO[];
  events: ConsentEventDTO[];
}

// Datos reales de la base del local. Nada de esto se estima ni se inventa.
export interface MarketingSummaryDTO {
  customers: {
    total: number;
    // Clientes con un email cargado (no quiere decir que aceptaron recibir promociones).
    withEmail: number;
  };
  consent: {
    // Aceptaron recibir promociones por email / pidieron la baja.
    emailGranted: number;
    emailRevoked: number;
  };
  // Campañas por estado.
  campaigns: {
    total: number;
    drafts: number;
    cancelled: number;
    // Programadas, enviando, pausadas, finalizadas o fallidas: 0 mientras no haya un canal conectado.
    other: number;
  };
  // Resultados de todas las campañas. "Enviado" y "entregado" no son lo mismo; las ventas son las
  // atribuidas por cupón (pedidos entregados), no las incrementales.
  results: {
    sent: number;
    delivered: number;
    orders: number;
    revenue: number;
    discountGiven: number;
  };
  generatedAt: string;
}
