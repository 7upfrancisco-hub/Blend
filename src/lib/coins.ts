// Blend Coins: la unidad con la que se le muestra al cliente el valor de sus
// beneficios de Fidelización. Es solo una forma de mostrarlo: el local configura
// todo en pesos y el sistema sigue calculando en pesos. Sin imports de server:
// se usa desde el cliente.
//
// Equivalencia fija de plataforma: 100 pesos = 1 coin.

export const PESOS_PER_COIN = 100;

// Décimas de coin que entran en `pesos`, truncadas (nunca se promete de más):
// $ 8.070 = 80,7 coins = 807 décimas. Se cuenta en centavos enteros para que un
// número como 80,7 no se escriba 80,6 por un error de redondeo de los decimales.
function coinTenths(pesos: number): number {
  const cents = Math.round(Math.max(0, pesos) * 100);
  return Math.floor(cents / (PESOS_PER_COIN * 10));
}

// "80" (exacto), "80,5" (con un decimal cuando no es redondo), "1.000" (miles con punto).
export function formatCoins(pesos: number): string {
  const tenths = coinTenths(pesos);
  const whole = Math.floor(tenths / 10);
  const decimal = tenths % 10;
  const wholeText = whole.toLocaleString("es-AR");
  return decimal === 0 ? wholeText : `${wholeText},${decimal}`;
}

// "80 coins", "1 coin", "80,5 coins".
export function coinsText(pesos: number): string {
  return `${formatCoins(pesos)} ${coinTenths(pesos) === 10 ? "coin" : "coins"}`;
}
