// Moneda de Blend: azul marino con aro dorado y la "b." de la marca en blanco, con
// el punto rojo (igual que el wordmark). Es la misma en todos los locales de Blend.
// SVG propio, sin imágenes ni fuentes externas, así se ve igual con el tema claro
// y el oscuro.
import { useId } from "react";

export default function BlendCoin({
  size = 24,
  className = "",
  title = "Blend Coin",
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  // Ids únicos por moneda: dos monedas en la misma pantalla no pisan su degradé.
  const id = `bc${useId().replace(/:/g, "")}`;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={"inline-block shrink-0 " + className}
      role="img"
      aria-label={title}
    >
      <defs>
        <linearGradient id={`${id}-face`} x1="6" y1="3" x2="26" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#1D5CA8" />
          <stop offset="0.5" stopColor="#0B2D5B" />
          <stop offset="1" stopColor="#071F40" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFE08A" />
          <stop offset="0.5" stopColor="#F2B632" />
          <stop offset="1" stopColor="#B8820A" />
        </linearGradient>
      </defs>
      {/* aro dorado */}
      <circle cx="16" cy="16" r="15" fill={`url(#${id}-rim)`} />
      {/* cara azul marino */}
      <circle cx="16" cy="16" r="13" fill={`url(#${id}-face)`} />
      <circle cx="16" cy="16" r="11.2" fill="none" stroke="#F7C94F" strokeOpacity="0.7" strokeWidth="0.8" />
      {/* la "b": palo y panza */}
      <rect x="10.4" y="7.2" width="3" height="14.2" rx="1.5" fill="#FFFFFF" />
      <circle cx="16.7" cy="17.1" r="4.3" fill="none" stroke="#FFFFFF" strokeWidth="3" />
      {/* el punto rojo de la marca */}
      <circle cx="22.5" cy="21.6" r="1.7" fill="#EF4444" />
      {/* brillo */}
      <path d="M7.6 12.2A9.6 9.6 0 0 1 14.2 6.4" fill="none" stroke="#FFFFFF" strokeOpacity="0.3" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
