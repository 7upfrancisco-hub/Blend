// Argentina es UTC-3 fijo (sin horario de verano): la medianoche de allá son las 03:00 UTC.
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

// Inicio del día de hoy en horario de Argentina.
export function argentinaDayStart(now: Date = new Date()): Date {
  const art = new Date(now.getTime() - AR_OFFSET_MS);
  return new Date(Date.UTC(art.getUTCFullYear(), art.getUTCMonth(), art.getUTCDate(), 3, 0, 0));
}

// Inicio de la jornada operativa de hoy: el "día" del local no siempre empieza a medianoche (un
// bar que cierra a las 3 quiere que el pedido de la 1:30 cuente para la jornada anterior).
// `cutoffMinutes` son los minutos después de la medianoche argentina en que arranca la jornada
// (0 = medianoche, 300 = 05:00). Antes de esa hora seguimos en la jornada de ayer.
export function operationalDayStart(cutoffMinutes: number, now: Date = new Date()): Date {
  const art = new Date(now.getTime() - AR_OFFSET_MS);
  const minutesIntoDay = art.getUTCHours() * 60 + art.getUTCMinutes();
  let startLocal =
    Date.UTC(art.getUTCFullYear(), art.getUTCMonth(), art.getUTCDate()) + cutoffMinutes * 60_000;
  if (minutesIntoDay < cutoffMinutes) startLocal -= 24 * 60 * 60 * 1000;
  return new Date(startLocal + AR_OFFSET_MS);
}

// Inicio del mes en curso (día 1, 00:00 de Argentina). Es el mismo corte que usan la
// numeración mensual de pedidos y la facturación.
export function argentinaMonthStart(now: Date = new Date()): Date {
  const art = new Date(now.getTime() - AR_OFFSET_MS);
  return new Date(Date.UTC(art.getUTCFullYear(), art.getUTCMonth(), 1, 3, 0, 0));
}
