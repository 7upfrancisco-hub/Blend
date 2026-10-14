import { notFound } from "next/navigation";
import type { Metadata } from "next";
import InstalarClient from "./instalar-client";
import StorefrontTheme from "@/components/StorefrontTheme";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { tenantShareMetadata } from "@/lib/share-metadata";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Destino del QR del local. Enlaza el manifest del local (igual que /menu) para
// que el navegador ofrezca instalar ESTE local y no otro.
export async function generateMetadata({
  params,
}: {
  params: { tenant: string };
}): Promise<Metadata> {
  const tenant = await resolveTenantBySlug(params.tenant);
  const title = tenant ? `Instalá ${tenant.name}` : undefined;
  return {
    title,
    manifest: `/${params.tenant}/manifest.webmanifest`,
    ...(tenant ? tenantShareMetadata(params.tenant, tenant.name, title!) : {}),
  };
}

export default async function InstalarPage({
  params,
}: {
  params: { tenant: string };
}) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) notFound();

  const settings = await prisma.settings
    .findUnique({
      where: { tenantId: tenant.id },
      select: { storeName: true, iconUrl: true },
    })
    .catch(() => null);

  return (
    <StorefrontTheme tenantId={tenant.id}>
      <InstalarClient
        tenantSlug={tenant.slug}
        storeName={settings?.storeName ?? tenant.name}
        iconUrl={settings?.iconUrl ?? `/api/pwa-icon?size=192&tenant=${tenant.slug}`}
      />
    </StorefrontTheme>
  );
}
