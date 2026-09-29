import localFont from "next/font/local";

// Tipografía de la marca Blend (Plus Jakarta Sans, del brand board del
// usuario): portada, login y wordmark. Variable (200–800), subset latin,
// @fontsource-variable 5.3.0, licencia OFL — autohosteada en el repo por el
// mismo motivo que las de la carta (ver storefront-font-loaders.ts): el build
// no depende de Google. Se expone como CSS var y Tailwind la usa como
// `font-blend`.
export const blendFont = localFont({
  src: "./fonts/blend/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-blend",
  display: "swap",
});
