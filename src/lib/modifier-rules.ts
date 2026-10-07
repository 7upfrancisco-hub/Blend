// Reglas de un grupo de adicionales que deben cumplirse al guardarlo. Si no, el
// producto queda imposible de pedir: el pedido exige entre `min` y `max` opciones
// ACTIVAS elegidas, así que un mínimo mayor que las opciones activas (o mayor que
// el máximo) nunca se puede cumplir y el cliente no puede finalizar la compra.
export function modifierGroupError(g: {
  min: number;
  max: number;
  active: boolean;
  activeOptions: number;
}): string | null {
  if (g.min > g.max) return "El mínimo no puede ser mayor al máximo.";
  if (g.active && g.min > g.activeOptions) {
    return `El mínimo (${g.min}) es mayor que las opciones activas (${g.activeOptions}): nadie podría pedir este producto. Bajá el mínimo o activá más opciones.`;
  }
  return null;
}
