import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import ClubClient from "./club-client";
import StorefrontTheme from "@/components/StorefrontTheme";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { tenantShareMetadata } from "@/lib/share-metadata";
import { getPublicClub } from "@/lib/club";
import { storefrontFontClassName } from "@/lib/storefront-font-loaders";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: { tenant: string };
}): Promise<Metadata> {
  const tenant = await resolveTenantBySlug(params.tenant);
  const title = tenant ? `Club | ${tenant.name}` : undefined;
  return {
    title,
    manifest: `/${params.tenant}/manifest.webmanifest`,
    ...(tenant ? tenantShareMetadata(params.tenant, tenant.name, title!) : {}),
  };
}

// El Club solo existe si el local lo tiene activo y prendido (y con Fidelización activa). Si no,
// la dirección manda a la carta: nadie queda en una página vacía. El contenido llega ya cargado (no hay
// pantalla de "Cargando"), con la tipografía de los títulos que eligió el local.
export default async function ClubPage({ params }: { params: { tenant: string } }) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) notFound();
  const club = await getPublicClub(tenant.id, tenant.name).catch(() => null);
  if (!club) redirect(`/${tenant.slug}/menu`);
  const headingFont = club.content.style.headingFont;

  return (
    <StorefrontTheme tenantId={tenant.id}>
      <ClubClient
        tenantSlug={tenant.slug}
        club={club}
        headingClass={headingFont ? storefrontFontClassName(headingFont) : ""}
      />
    </StorefrontTheme>
  );
}
