import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Mensajería entre Blend y los locales (avisos + chat del asistente). Server-only.

export const MESSAGE_MAX_LENGTH = 1000;

// Avisos que le corresponden a un local: los dirigidos a él y los generales
// (tenantId null), pero solo los posteriores al alta del local — un local nuevo
// no tiene que ver (ni contar como "sin leer") avisos de antes de que existiera.
export async function announcementsWhere(
  tenantId: string
): Promise<Prisma.AnnouncementWhereInput | null> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { createdAt: true },
  });
  if (!tenant) return null;
  return {
    createdAt: { gte: tenant.createdAt },
    OR: [{ tenantId }, { tenantId: null }],
  };
}
