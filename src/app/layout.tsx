import type { Metadata } from "next";
import "./globals.css";
import { blendFont } from "@/lib/blend-font";
import { baseUrl } from "@/lib/base-url";

// Título de respaldo para cualquier página sin el suyo propio (/admin,
// /comanda, /login, /blend-admin, /) — Blend es la marca de la plataforma,
// no la de ningún local. Las páginas públicas de cada tenant (menú,
// checkout, pedido) pisan esto con el nombre real del local en su propio
// generateMetadata; acá abajo, "Blend" es lo correcto siempre.
// Vista previa al compartir: todo link de Blend (portada, login, paneles) muestra el
// logo de Blend. Las páginas de cada local pisan esto con la imagen del local (ver
// share-metadata.ts). Sin openGraph.title a propósito: el título de cada página
// (p. ej. "Blend | Super-admin") es el que se muestra.
const SHARE_IMAGE = `${baseUrl()}/blend-logo.png`;

export const metadata: Metadata = {
  title: "Blend",
  description: "Menú digital y comanda para locales gastronómicos",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default" },
  openGraph: {
    type: "website",
    siteName: "Blend",
    images: [{ url: SHARE_IMAGE, width: 1200, height: 630, alt: "Blend" }],
  },
  twitter: { card: "summary_large_image", images: [SHARE_IMAGE] },
};

// Aplica el tema del storefront elegido por el cliente ANTES del primer paint,
// para que no haya un flash de tema oscuro cuando eligió claro (o al revés).
// Solo toca <html data-store-theme>; el CSS de `.storefront` hace el resto.
const THEME_INIT = `try{var t=localStorage.getItem('blend-theme');if(t==='light'||t==='dark')document.documentElement.dataset.storeTheme=t}catch(e){}`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className={blendFont.variable}>
      <body>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
        {children}
      </body>
    </html>
  );
}
