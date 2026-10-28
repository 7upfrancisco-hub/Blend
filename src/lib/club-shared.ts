// Club (integración "club"): tipos y límites compartidos entre el servidor, el panel del local y la
// página pública. Sin Prisma ni imports de server: se usa desde el cliente.

export const CLUB_KEY = "club" as const;

export const CLUB_TITLE_MAX = 80;
export const CLUB_STORY_MAX = 4000;
export const CLUB_GALLERY_MAX = 12;
// Lado más largo de las fotos de la galería (se achican antes de subir).
export const CLUB_GALLERY_DIM = 1400;

// Lo que edita el local en el panel.
export interface ClubSettingsDTO {
  enabled: boolean;
  title: string;
  story: string;
  gallery: string[];
}

// Un pedido en "Mis compras": solo lo mínimo. Sin dirección, teléfono ni detalle de lo pedido:
// el cliente se identifica con teléfono + email, que no es un secreto, así que no se expone más.
export interface ClubOrderDTO {
  id: string;
  number: number;
  createdAt: string;
  total: number;
  status: "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "READY" | "DELIVERED" | "CANCELLED";
  // Nombre del beneficio usado en ese pedido, si lo hubo.
  rewardName: string | null;
}

export const CLUB_ORDER_STATUS_LABEL: Record<ClubOrderDTO["status"], string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo",
  DELIVERED: "Entregado",
  CANCELLED: "Cancelado",
};
