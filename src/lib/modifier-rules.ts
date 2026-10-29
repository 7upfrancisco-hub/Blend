// Reglas de un grupo de adicionales que deben cumplirse al guardarlo. Si no, el
// producto queda imposible de pedir: el pedido exige entre `min` y `max` opciones
// ACTIVAS elegidas, así que un mínimo mayor que las opciones activas (o mayor que
// el máximo) nunca se puede cumplir y el cliente no puede finalizar la compra.
// Si el grupo permite repetir, una misma opción se puede elegir varias veces: con
// una sola opción activa alcanza para cualquier mínimo.
export function modifierGroupError(g: {
  min: number;
  max: number;
  active: boolean;
  activeOptions: number;
  allowRepeat?: boolean;
}): string | null {
  if (g.min > g.max) return "El mínimo no puede ser mayor al máximo.";
  if (g.active && g.allowRepeat && g.min > 0 && g.activeOptions === 0) {
    return "El mínimo es mayor a 0 y no hay opciones activas: nadie podría pedir este producto. Activá al menos una opción.";
  }
  if (g.active && !g.allowRepeat && g.min > g.activeOptions) {
    return `El mínimo (${g.min}) es mayor que las opciones activas (${g.activeOptions}): nadie podría pedir este producto. Bajá el mínimo, activá más opciones o permití repetir opciones.`;
  }
  return null;
}
