// Contacto comercial de Blend (portada). Los números van en formato internacional
// sin "+" ni espacios (celular argentino: 549 + característica + número), y `display`
// es cómo se muestra. Lista vacía = la portada no muestra los botones de WhatsApp
// (solo "Ingresar"). El primero es el principal (botones del encabezado y de
// Integraciones); la sección de contacto muestra todos.
export const BLEND_WHATSAPPS: { number: string; display: string }[] = [
  { number: "5493462376810", display: "3462 37-6810" },
  { number: "5493462652142", display: "3462 65-2142" },
];

// Mail de contacto. Vacío = no se muestra.
export const BLEND_EMAIL = "";

export function whatsappLink(number: string, text: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

// Link del contacto principal, o null si no hay números cargados.
export function blendWhatsappLink(text: string): string | null {
  const main = BLEND_WHATSAPPS[0];
  return main ? whatsappLink(main.number, text) : null;
}
