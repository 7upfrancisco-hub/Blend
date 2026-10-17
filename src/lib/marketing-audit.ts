import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Registro de lo que se hace en Blend Marketing (quién, qué, cuándo). Solo server. Nunca
// se edita ni se borra. `details` no debe llevar datos personales de clientes: nombres de
// audiencias, filtros y números, sí.

type Db = Pick<typeof prisma, "marketingAuditLog">;

export async function logMarketingAudit(
  entry: {
    tenantId: string;
    actor: string | null;
    action: string;
    entityType: string;
    entityId: string | null;
    details?: Prisma.InputJsonValue;
  },
  db: Db = prisma
): Promise<void> {
  await db.marketingAuditLog.create({
    data: {
      tenantId: entry.tenantId,
      actor: entry.actor,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      details: entry.details,
    },
  });
}
