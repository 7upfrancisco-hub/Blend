import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { UserRole } from "@/lib/permissions";
import { getUserName, getUserRole } from "@/lib/tenant";
import type { AuditAction, AuditEntityType } from "@/lib/audit-shared";

// Registro de auditoría (roles y permisos, etapa 4). Solo se ESCRIBE desde acá: no hay ninguna
// ruta que modifique ni borre registros, y solo el gerente puede consultarlos
// (/api/admin/audit). Donde el cambio ya corre dentro de una transacción, el registro se
// escribe en la MISMA transacción: o quedan los dos o ninguno.

export interface Actor {
  username: string;
  role: UserRole | null;
}

// Quién hace el request: sale de la sesión validada por middleware.ts, nunca del navegador.
export function getActor(request: Request): Actor {
  return { username: getUserName(request) ?? "desconocido", role: getUserRole(request) };
}

type Db = Prisma.TransactionClient | typeof prisma;

export interface AuditEntry {
  tenantId: string;
  actor: Actor;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: string | null;
  entityLabel?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

const json = (v: unknown) => (v === undefined ? undefined : (v as Prisma.InputJsonValue));

export function recordAudit(db: Db, e: AuditEntry) {
  return db.auditLog.create({
    data: {
      tenantId: e.tenantId,
      actorUsername: e.actor.username,
      actorRole: e.actor.role,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId ?? null,
      entityLabel: e.entityLabel ?? null,
      before: json(e.before),
      after: json(e.after),
      reason: e.reason ?? null,
    },
  });
}

// Para cuando el cambio ya se guardó y el registro va aparte: que un fallo del registro no
// deshaga ni trabe una operación del local, pero que quede en el log del servidor.
export async function recordAuditSafe(db: Db, e: AuditEntry) {
  try {
    await recordAudit(db, e);
  } catch (err) {
    console.error("Auditoría: no se pudo registrar", e.action, err);
  }
}
