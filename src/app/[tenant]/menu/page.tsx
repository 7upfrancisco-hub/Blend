import { notFound } from "next/navigation";
import type { Metadata } from "next";
import MenuClient from "./menu-client";
import StorefrontTheme from "@/components/StorefrontTheme";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { tenantShareMetadata } from "@/lib/share-metadata";

export const dynamic = "force-dynamic";

// El manifest por tenant no es el archivo especial `manifest.ts` de Next
// (no funciona dentro de un segmento dinámico, ver la route al lado del
// route.ts en manifest.webmanifest/) — se enlaza a mano acá.
//
// El título también se resuelve acá (no en el layout raíz, que tiene
// "Rowlys | Pedidos online" fijo como fallback): sin esto, la pestaña del
// navegador mostraba "Rowlys" para CUALQUIER local — un bug real en
// multi-tenant, no solo cosmético.
export async function generateMetadata({
  params,
}: {
  params: { tenant: string };
}): Promise<Metadata> {
  const tenant = await resolveTenantBySlug(params.tenant);
  const title = tenant ? `${tenant.name} | Pedidos online` : undefined;
  return {
    title,
    manifest: `/${params.tenant}/manifest.webmanifest`,
    ...(tenant ? tenantShareMetadata(params.tenant, tenant.name, title!) : {}),
  };
}

export default async function MenuPage({
  params,
}: {
  params: { tenant: string };
}) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) notFound();

  return (
    <StorefrontTheme tenantId={tenant.id}>
      <MenuClient tenantSlug={tenant.slug} />
    </StorefrontTheme>
  );
}
