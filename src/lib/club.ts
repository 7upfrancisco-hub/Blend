import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import { isLoyaltyEnabled, publicLoyaltyPrograms } from "@/lib/loyalty";
import { publicSurprises } from "@/lib/loyalty-surprise-panel";
import { getPublicMenu } from "@/lib/public-menu";
import type { CategoryDTO } from "@/types";
import { DEFAULT_THEME_COLOR, isValidHex } from "@/lib/theme-color";
import {
  CLUB_CONTENT_VERSION,
  CLUB_KEY,
  CLUB_TITLE_MAX,
  clubToday,
  isClubImageUrl,
  isClubNewsLive,
  parseClubContent,
  resolveClubContent,
  resolveClubFavorites,
  type ClubContent,
  type ClubFavoriteDTO,
  type ClubMovementDTO,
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

function legacyGallery(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isClubImageUrl) : [];
}

export async function getClubSettings(tenantId: string): Promise<ClubSettingsDTO> {
  const row = await prisma.clubSettings.findUnique({ where: { tenantId } });
  return {
    enabled: row?.enabled ?? false,
    title: row?.title ?? "",
    content: resolveClubContent(row?.content, row?.story ?? "", legacyGallery(row?.gallery)),
  };
}

// Valida lo que manda el panel (interruptor, título y contenido de la landing).
export function parseClubSettings(body: unknown): { ok: true; data: ClubSettingsDTO } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.enabled !== "boolean") return { ok: false, error: "Falta indicar si el Club está activado." };
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (title.length > CLUB_TITLE_MAX) {
    return { ok: false, error: `El título no puede pasar de ${CLUB_TITLE_MAX} caracteres.` };
  }
  const content = parseClubContent(b.content);
  if (!content.ok) return content;
  return { ok: true, data: { enabled: b.enabled, title, content: content.content } };
}

export async function saveClubSettings(tenantId: string, data: ClubSettingsDTO): Promise<ClubSettingsDTO> {
  // La versión marca que el local ya guardó la landing: desde ahí valen sus secciones y no lo de antes.
  const content = { version: CLUB_CONTENT_VERSION, ...data.content } as unknown as Prisma.InputJsonValue;
  const row = await prisma.clubSettings.upsert({
    where: { tenantId },
    create: { tenantId, enabled: data.enabled, title: data.title, content },
    update: { enabled: data.enabled, title: data.title, content },
  });
  return {
    enabled: row.enabled,
    title: row.title,
    content: resolveClubContent(row.content, row.story, legacyGallery(row.gallery)),
  };
}

// Lo que ve cualquiera que abre /[slug]/club (sin identificarse). null si el Club no se muestra.
export interface PublicClubDTO {
  storeName: string;
  coverImageUrl: string | null;
  iconUrl: string | null;
  instagramHandle: string | null;
  title: string;
  content: ClubContent;
  // Personajes decorativos: los del Club o, si no cargó ninguno, las imágenes del pie de la carta.
  characters: string[];
  // Las imágenes del pie de la carta (lo que se usa de personajes si el Club no tiene propios).
  footerCharacters: string[];
  // Color de la marca (Personalización).
  accent: string;
  programs: NonNullable<Awaited<ReturnType<typeof publicLoyaltyPrograms>>>;
  surprises: Awaited<ReturnType<typeof publicSurprises>>;
  // Favoritos resueltos con la carta de hoy (precio y disponibilidad vigentes), en el orden elegido.
  favorites: ClubFavoriteDTO[];
}

export async function getPublicClub(tenantId: string, tenantName: string): Promise<PublicClubDTO | null> {
  if (!(await isClubEnabled(tenantId))) return null;
  const club = await buildClubDTO(tenantId, tenantName);
  // El público solo recibe las novedades que ya se publicaron (los borradores y las programadas no salen del servidor).
  const today = clubToday();
  const news = club.content.world.news.filter((n) => isClubNewsLive(n, today));
  return { ...club, content: { ...club.content, world: { ...club.content.world, news } } };
}

// Lo mismo que ve el público, pero sin exigir que el Club esté publicado: es lo que usa la vista previa del
// panel (el gerente mira cómo queda antes de prenderlo).
export async function getPreviewClub(tenantId: string, tenantName: string): Promise<PublicClubDTO> {
  return buildClubDTO(tenantId, tenantName);
}

async function buildClubDTO(tenantId: string, tenantName: string): Promise<PublicClubDTO> {
  const [club, settings, programs, surprises] = await Promise.all([
    getClubSettings(tenantId),
    prisma.settings.findUnique({
      where: { tenantId },
      select: {
        storeName: true,
        coverImageUrl: true,
        iconUrl: true,
        instagramHandle: true,
        themeColor: true,
        footerImageLeftUrl: true,
        footerImageRightUrl: true,
      },
    }),
    publicLoyaltyPrograms(tenantId),
    publicSurprises(tenantId),
  ]);
  const fallbackCharacters = [settings?.footerImageRightUrl, settings?.footerImageLeftUrl].filter(isClubImageUrl);
  // La carta solo se consulta si hay favoritos elegidos y la sección está prendida.
  const { favorites: fav } = club.content;
  const favorites =
    fav.enabled && fav.productIds.length > 0
      ? resolveClubFavorites((await getPublicMenu(tenantId).catch(() => [])) as unknown as CategoryDTO[], fav.productIds)
      : [];
  return {
    favorites,
    storeName: settings?.storeName || tenantName,
    coverImageUrl: settings?.coverImageUrl ?? null,
    iconUrl: settings?.iconUrl ?? null,
    instagramHandle: settings?.instagramHandle ?? null,
    title: club.title,
    content: club.content,
    characters: club.content.characters.length > 0 ? club.content.characters : fallbackCharacters,
    footerCharacters: fallbackCharacters,
    accent: isValidHex(settings?.themeColor) ? settings!.themeColor! : DEFAULT_THEME_COLOR,
    programs: programs ?? [],
    surprises,
  };
}

// Últimos movimientos de Fidelización del cliente, para el detalle del próximo beneficio. Solo lo que suma, se
// anula, se desbloquea o se usa; sin las notas (que pueden nombrar a quien atendió).
const MAX_CLUB_MOVEMENTS = 8;

export async function getClubMovements(tenantId: string, customerId: string): Promise<ClubMovementDTO[]> {
  const txs = await prisma.loyaltyTransaction.findMany({
    where: { tenantId, customerId, type: { in: ["EARN", "REVERSAL", "ISSUE", "REDEEM"] } },
    orderBy: { createdAt: "desc" },
    take: MAX_CLUB_MOVEMENTS,
    select: { id: true, type: true, amount: true, programId: true, orderId: true, createdAt: true },
  });
  const orderIds = [...new Set(txs.map((t) => t.orderId).filter((x): x is string => !!x))];
  const orders = orderIds.length
    ? await prisma.order.findMany({ where: { id: { in: orderIds }, tenantId }, select: { id: true, number: true } })
    : [];
  const numberOf = new Map(orders.map((o) => [o.id, o.number]));
  return txs.map((t) => ({
    id: t.id,
    kind: t.type as ClubMovementDTO["kind"],
    amount: t.amount,
    programId: t.programId,
    orderNumber: t.orderId ? (numberOf.get(t.orderId) ?? null) : null,
    createdAt: t.createdAt.toISOString(),
  }));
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
