// Server-only: autohostea las 8 tipografías curadas con `next/font/local`
// (se sirven desde el propio dominio, sin pegarle a Google en runtime ni meter
// un <link> externo). Separado de storefront-fonts.ts (la lista "pura") para
// no arrastrar los 8 loaders al bundle del cliente — esto solo lo importa
// StorefrontTheme.tsx.
//
// Los .woff2 (subset latin, el mismo que se pedía a Google) están commiteados
// en ./fonts/storefront — sacados de los paquetes @fontsource 5.3.0, licencia
// OFL. Antes se usaba `next/font/google`, que los baja en CADA build: si
// Google Fonts no respondía justo en ese momento, el deploy fallaba con
// "Cannot read properties of null (reading '1')" (pasó el 2026-09-29).
//
// next/font exige que cada llamada tenga argumentos literales (se analiza en
// build), por eso no hay un helper que arme los `src`.
import localFont from "next/font/local";
import { DEFAULT_STOREFRONT_FONT } from "./storefront-fonts";

const inter = localFont({
  src: "./fonts/storefront/inter-latin-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
});
const poppins = localFont({
  src: [
    { path: "./fonts/storefront/poppins-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/poppins-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/storefront/poppins-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/storefront/poppins-latin-700-normal.woff2", weight: "700" },
  ],
  display: "swap",
});
const playfair = localFont({
  src: [
    { path: "./fonts/storefront/playfair-display-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/playfair-display-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/storefront/playfair-display-latin-700-normal.woff2", weight: "700" },
  ],
  display: "swap",
});
const montserrat = localFont({
  src: [
    { path: "./fonts/storefront/montserrat-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/montserrat-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/storefront/montserrat-latin-700-normal.woff2", weight: "700" },
  ],
  display: "swap",
});
const quicksand = localFont({
  src: [
    { path: "./fonts/storefront/quicksand-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/quicksand-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/storefront/quicksand-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/storefront/quicksand-latin-700-normal.woff2", weight: "700" },
  ],
  display: "swap",
});
const oswald = localFont({
  src: [
    { path: "./fonts/storefront/oswald-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/oswald-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/storefront/oswald-latin-600-normal.woff2", weight: "600" },
  ],
  display: "swap",
});
const merriweather = localFont({
  src: [
    { path: "./fonts/storefront/merriweather-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/merriweather-latin-700-normal.woff2", weight: "700" },
  ],
  display: "swap",
});
const dmSans = localFont({
  src: [
    { path: "./fonts/storefront/dm-sans-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/storefront/dm-sans-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/storefront/dm-sans-latin-700-normal.woff2", weight: "700" },
  ],
  display: "swap",
});

const LOADERS: Record<string, { className: string }> = {
  inter,
  poppins,
  playfair,
  montserrat,
  quicksand,
  oswald,
  merriweather,
  dmsans: dmSans,
};

export function storefrontFontClassName(key?: string | null): string {
  return (LOADERS[key ?? ""] ?? LOADERS[DEFAULT_STOREFRONT_FONT]).className;
}
