import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import { isLoyaltyEnabled, publicLoyaltyPrograms } from "@/lib/loyalty";
import { publicSurprises } from "@/lib/loyalty-surprise-panel";
import {
  CLUB_GALLERY_MAX,
  CLUB_KEY,
  CLUB_STORY_MAX,
  CLUB_TITLE_MAX,
  type ClubOrderDTO,
  type ClubSettingsDTO,
} from "@/lib/club-shared";

// Club (integración paga "club"). Solo server. Es una extensión de Fidelización: la página y la
// zona privada solo existen si el local tiene las DOS integraciones activas y además prendió el
// interruptor del Club. Si cualquiera se apaga, la carta vuelve al "Mis beneficios" de siempre.

// ¿La integración está activa para este local? (no mira el interruptor del local)
export async function isClubIntegrationActive(tenantId: string): Promise<boolean> {
  return isIntegrationActive(tenantId, CLUB_KEY);
}

// ¿El Club se muestra a los clientes? Integración del Club + Fidelización + interruptor.
export async function isClubEnabled(tenantId: string): Promise<boolean> {
  const row = await prisma.clubSettings.findUnique({
    where: { tenantId },
    select: { enabled: true },
  });
  if (!row?.enabled) return false;
  const [club, loyalty] = await Promise.all([
    isClubIntegrationActive(tenantId),
    isLoyaltyEnabled(tenantId),
  ]);
  return club && loyalty;
}

// Para las rutas del panel: 409 (y no 403: el cliente de la API trata cualquier 403 como "local
// desactivado") si el local no tiene la integración del Club activa.
export async function clubGate(tenantId: string): Promise<NextResponse | null> {
  if (await isClubIntegrationActive(tenantId)) return null;
  return NextResponse.json(
    { error: "La integración del Club no está activa en este local." },
    { status: 409 }
  );
}

function galleryOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((u): u is string => typeof u === "string" && u.length > 0).slice(0, CLUB_GALLERY_MAX)
    : [];
}

export async function getClubSettings(tenantId: string): Promise<ClubSettingsDTO> {
  const row = await prisma.clubSettings.findUnique({ where: { tenantId } });
  return {
    enabled: row?.enabled ?? false,
    title: row?.title ?? "",
    story: row?.story ?? "",
    gallery: galleryOf(row?.gallery),
  };
}

// Valida y guarda lo que manda el panel. Las fotos tienen que ser imágenes ya subidas por la
// propia subida del panel (una URL http/https o una ruta del sitio), nunca texto cualquiera.
export function parseClubSettings(body: unknown): { ok: true; data: ClubSettingsDTO } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.enabled !== "boolean") return { ok: false, error: "Falta indicar si el Club está activado." };
  const title = typeof b.title === "string" ? b.title.trim() : "";
  const story = typeof b.story === "string" ? b.story.trim() : "";
  if (title.length > CLUB_TITLE_MAX) {
    return { ok: false, error: `El título no puede pasar de ${CLUB_TITLE_MAX} caracteres.` };
  }
  if (story.length > CLUB_STORY_MAX) {
    return { ok: false, error: `La historia no puede pasar de ${CLUB_STORY_MAX} caracteres.` };
  }
  if (!Array.isArray(b.gallery) || b.gallery.some((u) => typeof u !== "string")) {
    return { ok: false, error: "La galería no es válida." };
  }
  const gallery = (b.gallery as string[]).map((u) => u.trim()).filter(Boolean);
  if (gallery.length > CLUB_GALLERY_MAX) {
    return { ok: false, error: `La galería admite hasta ${CLUB_GALLERY_MAX} fotos.` };
  }
  if (gallery.some((u) => !/^(https?:\/\/|\/)/i.test(u) || u.length > 600)) {
    return { ok: false, error: "Alguna foto de la galería no es válida." };
  }
  return { ok: true, data: { enabled: b.enabled, title, story, gallery } };
}

export async function saveClubSettings(tenantId: string, data: ClubSettingsDTO): Promise<ClubSettingsDTO> {
  const row = await prisma.clubSettings.upsert({
    where: { tenantId },
    create: { tenantId, ...data },
    update: data,
  });
  return {
    enabled: row.enabled,
    title: row.title,
    story: row.story,
    gallery: galleryOf(row.gallery),
  };
}

// Lo que ve cualquiera que abre /[slug]/club (sin identificarse). null si el Club no se muestra.
export interface PublicClubDTO {
  storeName: string;
  coverImageUrl: string | null;
  iconUrl: string | null;
  instagramHandle: string | null;
  title: string;
  story: string;
  gallery: string[];
  programs: NonNullable<Awaited<ReturnType<typeof publicLoyaltyPrograms>>>;
  surprises: Awaited<ReturnType<typeof publicSurprises>>;
}

export async function getPublicClub(tenantId: string, tenantName: string): Promise<PublicClubDTO | null> {
  if (!(await isClubEnabled(tenantId))) return null;
  const [club, settings, programs, surprises] = await Promise.all([
    getClubSettings(tenantId),
    prisma.settings.findUnique({
      where: { tenantId },
      select: { storeName: true, coverImageUrl: true, iconUrl: true, instagramHandle: true },
    }),
    publicLoyaltyPrograms(tenantId),
    publicSurprises(tenantId),
  ]);
  return {
    storeName: settings?.storeName || tenantName,
    coverImageUrl: settings?.coverImageUrl ?? null,
    iconUrl: settings?.iconUrl ?? null,
    instagramHandle: settings?.instagramHandle ?? null,
    title: club.title,
    story: club.story,
    gallery: club.gallery,
    programs: programs ?? [],
    surprises,
  };
}

// Últimas compras del cliente para "Mis compras". Solo lo mínimo (ver ClubOrderDTO).
const MAX_CLUB_ORDERS = 20;

export async function getClubOrders(tenantId: string, customerId: string): Promise<ClubOrderDTO[]> {
  const orders = await prisma.order.findMany({
    where: { tenantId, customerId },
    orderBy: { createdAt: "desc" },
    take: MAX_CLUB_ORDERS,
    select: {
      id: true,
      number: true,
      createdAt: true,
      total: true,
      status: true,
      loyaltyProgramName: true,
      loyaltyDiscount: true,
    },
  });
  return orders.map((o) => ({
    id: o.id,
    number: o.number,
    createdAt: o.createdAt.toISOString(),
    total: o.total,
    status: o.status,
    rewardName: o.loyaltyDiscount > 0 ? (o.loyaltyProgramName ?? "Beneficio") : null,
  }));
}
