import type { Metadata } from "next";
import { baseUrl } from "@/lib/base-url";

// Vista previa al compartir un link (WhatsApp, redes). Los links de Blend (portada,
// login, paneles) usan el logo de Blend (ver el layout raíz); los de un local usan
// el ícono propio de ese local: el que subió, o el generado con su inicial y su
// color (lo resuelve /<slug>/apple-icon). Sin esto el layout raíz pasaría el logo
// de Blend a las cartas de los locales.
export function tenantShareMetadata(
  slug: string,
  name: string,
  title: string
): Pick<Metadata, "openGraph" | "twitter" | "description"> {
  const description = `Pedí online en ${name}, para retiro o delivery.`;
  // URL absoluta: los chats no resuelven bien una relativa.
  const image = `${baseUrl()}/${slug}/apple-icon`;
  return {
    description,
    openGraph: {
      type: "website",
      siteName: name,
      title,
      description,
      images: [{ url: image, width: 180, height: 180, alt: name }],
    },
    twitter: { card: "summary", title, description, images: [image] },
  };
}
