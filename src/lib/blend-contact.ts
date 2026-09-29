// Contacto comercial de Blend (portada). Número en formato internacional sin
// "+" ni espacios, ej. "5491122334455". Vacío = la portada no muestra los
// botones de WhatsApp (solo "Ingresar").
export const BLEND_WHATSAPP = "";

export function blendWhatsappLink(text: string): string | null {
  if (!BLEND_WHATSAPP) return null;
  return `https://wa.me/${BLEND_WHATSAPP}?text=${encodeURIComponent(text)}`;
}
