// Reglas de envío de Blend Marketing: frecuencia, horario y límites. Puro (la hora llega por
// parámetro), sin imports de server.
//
// Son valores de partida PROTECTORES. La política definitiva por comercio (frecuencia, horario y
// presupuesto) sigue pendiente de decidir; cuando se defina, estos valores pasan a ser los
// predeterminados de una configuración por local.

// Un cliente que ya recibió una campaña en los últimos N días no recibe otra.
export const FREQUENCY_COOLDOWN_DAYS = 7;

// Horario de silencio (hora de Argentina): no se envía entre las 22:00 y las 08:00.
export const QUIET_FROM_HOUR = 22;
export const QUIET_TO_HOUR = 8;

// Tope de mensajes enviados por día en TODO Blend (suma de todos los locales), para no saturar el
// servidor ni el plan del proveedor de envío. Es un tope global, no por local: salen los primeros
// 100 mails del día en el orden en que se piden, sin preferencias entre locales ni entre clientes;
// lo que queda se retoma al día siguiente (el día se cuenta en hora de Argentina).
export const DAILY_SEND_LIMIT = 100;

// Mensajes que procesa una corrida del envío.
export const BATCH_SIZE = 50;

// Intentos por mensaje antes de darlo por fallido, y espera entre intentos (minutos, se duplica).
export const MAX_ATTEMPTS = 3;
export const RETRY_BASE_MINUTES = 2;

const AR_OFFSET_MS = -3 * 60 * 60 * 1000; // Argentina no usa horario de verano.

// Hora (0-23) en Argentina de un instante.
export function arHour(at: Date): number {
  return new Date(at.getTime() + AR_OFFSET_MS).getUTCHours();
}

export function isQuietHour(at: Date): boolean {
  const h = arHour(at);
  return h >= QUIET_FROM_HOUR || h < QUIET_TO_HOUR;
}

// Medianoche de hoy en Argentina, expresada como instante UTC.
export function arDayStart(at: Date): Date {
  const local = new Date(at.getTime() + AR_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - AR_OFFSET_MS);
}

// Hasta cuántos días adelante se puede programar un envío.
export const MAX_SCHEDULE_DAYS = 90;

// Un día "YYYY-MM-DD" a las `hour` en Argentina, como instante (por defecto, cuando termina el horario
// de silencio). null si no es una fecha válida. La programación es por DÍA: el envío sale en la primera
// corrida automática de ese día, a partir de esa hora.
export function arDayAt(dateStr: string, hour: number = QUIET_TO_HOUR): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d, hour - AR_OFFSET_MS / 3_600_000, 0));
  // Rechaza fechas que JavaScript "corrige" (31 de febrero, mes 13...).
  const check = new Date(date.getTime() + AR_OFFSET_MS);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return date;
}

export function retryDelayMs(attemptsSoFar: number): number {
  return RETRY_BASE_MINUTES * 2 ** Math.max(0, attemptsSoFar - 1) * 60 * 1000;
}

export function frequencyCutoff(at: Date): Date {
  return new Date(at.getTime() - FREQUENCY_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
}
