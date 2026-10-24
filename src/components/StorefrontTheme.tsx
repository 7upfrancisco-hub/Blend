import { prisma } from "@/lib/prisma";
import { deriveStorefrontTheme, storefrontThemeInitScript } from "@/lib/theme-color";
import { storefrontFontClassName } from "@/lib/storefront-font-loaders";

// Envuelve cualquier página del storefront del cliente (home, /menu,
// /checkout, /pedido/[id]): lee el color de marca y la tipografía que el
// local eligió en /admin/configuracion, y los inyecta como CSS vars + clase
// de fuente en un div ancestro. El contenido interno (los "-client.tsx")
// no cambia nada — sigue usando `text-accent` / `bg-accent-solid` / etc. de
// siempre, definidos en globals.css; acá solo se decide a qué color apuntan
// esas variables para ESTE request.
//
// También decide con qué tema (claro/oscuro) arranca la carta: el script de
// layout.tsx ya aplicó la elección del cliente si la hay (localStorage); solo
// si no hay ninguna se usa la del local. Corre antes de pintar el contenido,
// para que no haya parpadeo del tema equivocado.
export default async function StorefrontTheme({
  tenantId,
  children,
}: {
  tenantId: string;
  children: React.ReactNode;
}) {
  const settings = await prisma.settings
    .findUnique({
      where: { tenantId },
      select: { themeColor: true, themeFont: true, themeOnAccent: true, themeMode: true },
    })
    .catch(() => null);

  const theme = deriveStorefrontTheme(settings?.themeColor, settings?.themeOnAccent);
  const fontClassName = storefrontFontClassName(settings?.themeFont);
  const applyDefaultTheme = storefrontThemeInitScript(settings?.themeMode);

  return (
    <div className={fontClassName} style={theme as unknown as React.CSSProperties}>
      <script dangerouslySetInnerHTML={{ __html: applyDefaultTheme }} />
      {children}
    </div>
  );
}
