import { resolveTenantBySlug } from "@/lib/public-tenant";
import { prisma } from "@/lib/prisma";
import { renderPwaIcon } from "@/lib/pwa-icon";

export const dynamic = "force-dynamic";
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

// Ícono de la pestaña del navegador (favicon) de la carta de cada local. Sin
// este archivo, /<slug>/menu heredaría el de Blend (src/app/icon.png), que es
// la marca de la plataforma y no la del local. Misma lógica que apple-icon.tsx:
// el ícono que subió el local, o la inicial sobre su color de marca.
export default async function TabIcon({
  params,
}: {
  params: { tenant: string };
}) {
  const tenant = await resolveTenantBySlug(params.tenant);
  const settings = tenant
    ? await prisma.settings.findUnique({
        where: { tenantId: tenant.id },
        select: { storeName: true, themeColor: true, themeOnAccent: true, iconUrl: true },
      })
    : null;

  if (settings?.iconUrl) {
    return Response.redirect(settings.iconUrl);
  }

  return renderPwaIcon(
    64,
    settings?.storeName ?? tenant?.name ?? "Blend",
    settings?.themeColor ?? "#c92a2a",
    settings?.themeOnAccent ?? "white"
  );
}
