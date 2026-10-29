import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import ClubClient from "@/app/[tenant]/club/club-client";
import StorefrontTheme from "@/components/StorefrontTheme";
import { prisma } from "@/lib/prisma";
import { ROLE_HEADER, TENANT_HEADER } from "@/lib/tenant";
import { getPreviewClub, isClubIntegrationActive } from "@/lib/club";
import { STOREFRONT_FONT_OPTIONS } from "@/lib/storefront-fonts";
import { storefrontFontClassName } from "@/lib/storefront-font-loaders";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Vista previa del Club", robots: { index: false, follow: false } };

// Vista previa del Club para el gerente (se abre dentro de un marco en /admin/club). Muestra lo que está
// guardado y recibe por mensaje lo que se está editando, así se ve el cambio antes de publicarlo. Solo con
// sesión de gerente (el middleware ya lo exige; acá se repite) y con la integración del Club activa.
export default async function ClubPreviewPage() {
  const h = headers();
  const tenantId = h.get(TENANT_HEADER);
  if (!tenantId || h.get(ROLE_HEADER) !== "MANAGER") notFound();
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant || !(await isClubIntegrationActive(tenantId))) notFound();

  const club = await getPreviewClub(tenant.id, tenant.name);
  const headingClasses = Object.fromEntries(STOREFRONT_FONT_OPTIONS.map((f) => [f.key, storefrontFontClassName(f.key)]));

  return (
    <StorefrontTheme tenantId={tenant.id}>
      <ClubClient tenantSlug={tenant.slug} club={club} headingClass="" preview headingClasses={headingClasses} />
    </StorefrontTheme>
  );
}
