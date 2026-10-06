// Slugs que un local no puede usar: son rutas de la propia app (o archivos de
// la raíz). La URL de un local es /<slug>/menu, y un slug igual a una de estas
// rutas se pisaría con ella (por ejemplo "admin" o "login").
export const RESERVED_SLUGS = new Set([
  // Pantallas de la app
  "admin",
  "api",
  "blend-admin",
  "comanda",
  "inicio",
  "login",
  "logout",
  // Redirecciones heredadas (QR viejos)
  "menu",
  "checkout",
  "pedido",
  // Archivos y rutas especiales de la raíz
  "_next",
  "static",
  "uploads",
  "public",
  "sw",
  "manifest",
  "apple-icon",
  "icon",
  "favicon",
  "robots",
  "sitemap",
  // Nombres que confundirían a un cliente (parecen del sistema)
  "blend",
  "blendpanel",
  "soporte",
  "support",
  "app",
  "www",
]);

export const RESERVED_SLUG_MESSAGE =
  "Ese nombre está reservado por el sistema. Elegí otro slug.";

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.toLowerCase());
}
