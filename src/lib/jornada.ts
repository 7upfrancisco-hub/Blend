import { prisma } from "@/lib/prisma";
import { operationalDayStart } from "@/lib/ar-time";

// Tope del corte de jornada (12 h): más que eso ya no es "el día de hoy" del local.
export const MAX_DAY_CUTOFF_MINUTES = 12 * 60;

// Inicio de la jornada operativa de un local (ver operationalDayStart). Es lo que significa
// "hoy" para la comanda y el dashboard: pedidos de hoy, facturado de hoy, finalizados de la
// jornada. Con el corte en 0 (el valor por defecto) es la medianoche de siempre.
export async function getJornadaStart(tenantId: string, now: Date = new Date()): Promise<Date> {
  const settings = await prisma.settings.findUnique({
    where: { tenantId },
    select: { dayCutoffMinutes: true },
  });
  return operationalDayStart(settings?.dayCutoffMinutes ?? 0, now);
}
