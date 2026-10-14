import { notFound } from "next/navigation";
import type { Metadata } from "next";
import CheckoutClient from "./checkout-client";
import StorefrontTheme from "@/components/StorefrontTheme";
import { resolveTenantBySlug } from "@/lib/public-tenant";
import { tenantShareMetadata } from "@/lib/share-metadata";

export const dynamic = "force-dynamic";

// Ver la nota en src/app/[tenant]/menu/page.tsx sobre por qué esto se enlaza
// a mano en vez de usar el archivo especial `manifest.ts` — y sobre por qué
// el título también se resuelve acá (nombre del local, no el fallback fijo
// "Rowlys" del layout raíz).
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

export default async function CheckoutPage({
  params,
}: {
  params: { tenant: string };
}) {
  const tenant = await resolveTenantBySlug(params.tenant);
  if (!tenant) notFound();

  return (
    <StorefrontTheme tenantId={tenant.id}>
      <CheckoutClient tenantSlug={tenant.slug} />
    </StorefrontTheme>
  );
}
