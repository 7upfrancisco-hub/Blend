// Tipos y textos de Blend Marketing (integración paga "marketing"). Sin imports de
// server: se usa desde la pantalla del local.

export type MarketingTab = "resumen" | "canales";

export const TAB_LABELS: Record<MarketingTab, string> = {
  resumen: "Resumen",
  canales: "Canales y consentimiento",
};

// Canales por los que una campaña podría llegar al cliente. "available" = anda hoy;
// "pending" = todavía no hay integración de envío conectada (no se simula ningún envío).
export type ChannelStatus = "available" | "pending";

export interface ChannelInfo {
  key: "carta" | "email" | "whatsapp" | "push";
  name: string;
  status: ChannelStatus;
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
    detail:
      "Pendiente de conexión: hace falta un dominio propio verificado en el proveedor de mail y el consentimiento de cada cliente.",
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

// Datos reales de la base del local. Nada de esto se estima ni se inventa.
export interface MarketingSummaryDTO {
  customers: {
    total: number;
    // Clientes con un email cargado (no quiere decir que aceptaron recibir promociones).
    withEmail: number;
  };
  generatedAt: string;
}
