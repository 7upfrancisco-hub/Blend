import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import ClubClient from "./club-client";
import StorefrontTheme from "@/components/StorefrontTheme";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { tenantShareMetadata } from "@/lib/share-metadata";
import { isClubEnabled } from "@/lib/club";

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
// la dirección manda a la carta: nadie queda en una página vacía.
export default async function ClubPage({ params }: { params: { tenant: string } }) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) notFound();
  const enabled = await isClubEnabled(tenant.id).catch(() => false);
  if (!enabled) redirect(`/${tenant.slug}/menu`);

  return (
    <StorefrontTheme tenantId={tenant.id}>
      <ClubClient tenantSlug={tenant.slug} />
    </StorefrontTheme>
  );
}
