import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { paymentAvailability } from "@/lib/payment-availability";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { publicLoyaltyPrograms } from "@/lib/loyalty";
import { publicSurprises } from "@/lib/loyalty-surprise-panel";
import { isMarketingEnabled } from "@/lib/marketing";
import { isClubEnabled } from "@/lib/club";

export const dynamic = "force-dynamic";

// Publico (sin auth): solo expone el subconjunto de Settings que el
// cliente final necesita para el checkout (costo de envio, alias bancario,
// datos de contacto del local). Whitelist explicita, nunca spread de la fila
// completa, para que un campo nuevo agregado a futuro no se filtre solo.
export async function GET(
  request: Request,
  { params }: { params: { tenant: string } }
) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) {
    return NextResponse.json({ error: "Local no encontrado." }, { status: 404 });
  }

  // En paralelo: la config del local y sus programas de fidelización activos (null
  // si no tiene la integración).
  const [settings, loyaltyPrograms, loyaltySurprises, marketingOptIn, clubEnabled] = await Promise.all([
    prisma.settings.findUnique({ where: { tenantId: tenant.id } }),
    publicLoyaltyPrograms(tenant.id),
    // Sorpresas activas (lista vacía si el local no las tiene).
    publicSurprises(tenant.id),
    // Si el local tiene Blend Marketing, el checkout ofrece la casilla de promociones.
    isMarketingEnabled(tenant.id),
    // Si el local tiene el Club prendido, "Mis beneficios" de la carta lleva a /club.
    // Si la tabla del Club todavía no existe en la base, la carta sigue como siempre.
    isClubEnabled(tenant.id).catch(() => false),
  ]);

  const safe = settings ?? {
    storeName: tenant.name,
    storePhone: null,
    storeAddress: null,
    instagramHandle: null,
    tiktokHandle: null,
    deliveryFee: 0,
    bankAlias: null,
    storeOpen: true,
    deliveryEnabled: true,
    pickupEnabled: true,
    cashEnabled: true,
    bankTransferEnabled: true,
    closedTitle: null,
    closedMessage: null,
    closedImageUrl: null,
    prepTimeDeliveryMinutes: 10,
    prepTimePickupMinutes: 10,
    coverImageUrl: null,
    iconUrl: null,
    footerImageLeftUrl: null,
    footerImageRightUrl: null,
    footerColor: null,
    bannersEnabled: false,
    banners: [] as unknown,
  };

  const availability = paymentAvailability(settings);
  // Los banners solo salen si el local los prendió; la columna es Json, así
  // que se filtra a strings por las dudas.
  const banners =
    safe.bannersEnabled && Array.isArray(safe.banners)
      ? safe.banners.filter((b): b is string => typeof b === "string" && b.length > 0)
      : [];

  return NextResponse.json({
    storeName: safe.storeName,
    storePhone: safe.storePhone,
    storeAddress: safe.storeAddress,
    instagramHandle: safe.instagramHandle,
    tiktokHandle: safe.tiktokHandle,
    deliveryFee: safe.deliveryFee,
    bankAlias: safe.bankAlias,
    storeOpen: safe.storeOpen,
    deliveryEnabled: safe.deliveryEnabled,
    pickupEnabled: safe.pickupEnabled,
    // Ya combinados con el alias: Transferencia y Mercado Pago no se ofrecen si
    // el local no cargó su alias (ver src/lib/payment-availability.ts).
    cashEnabled: availability.cash,
    bankTransferEnabled: availability.bankTransfer,
    closedTitle: safe.closedTitle,
    closedMessage: safe.closedMessage,
    closedImageUrl: safe.closedImageUrl,
    prepTimeDeliveryMinutes: safe.prepTimeDeliveryMinutes,
    prepTimePickupMinutes: safe.prepTimePickupMinutes,
    coverImageUrl: safe.coverImageUrl,
    iconUrl: safe.iconUrl,
    footerImageLeftUrl: safe.footerImageLeftUrl,
    footerImageRightUrl: safe.footerImageRightUrl,
    footerColor: safe.footerColor,
    banners,
    mpEnabled: availability.mp,
    loyaltyPrograms,
    loyaltySurprises,
    marketingOptIn,
    clubEnabled,
  });
}
