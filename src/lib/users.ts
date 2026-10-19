import bcrypt from "bcryptjs";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { UserRole } from "@/lib/permissions";
import { recordAudit, type Actor } from "@/lib/audit";

// Administración de usuarios de un local (roles y permisos, etapa 2). Las rutas
// /api/admin/users son solo para el gerente (middleware.ts las deniega a la cocina) y
// toda la lógica vive acá para que se pueda probar sin pasar por HTTP.

export interface UserDTO {
  id: string;
  name: string | null;
  username: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
}

// Lo que ve la pantalla: igual que UserDTO más si la fila es la persona que está mirando.
export type UserListItem = UserDTO & { isSelf: boolean };

export class UserError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

const PASSWORD_MIN = 8;
// bcrypt solo mira los primeros 72 bytes: más largo que eso engaña (parece más segura de lo que es).
const PASSWORD_MAX = 72;

export const createUserSchema = z.object({
  name: z.string().trim().min(1, "Falta el nombre.").max(60, "El nombre es demasiado largo."),
  // Se guarda en minúsculas: así "Ana" y "ana" no pueden ser dos cuentas distintas.
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9._-]{3,32}$/,
      "El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo."
    ),
  password: z
    .string()
    .min(PASSWORD_MIN, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`)
    .max(PASSWORD_MAX, `La contraseña no puede pasar de ${PASSWORD_MAX} caracteres.`),
  role: z.enum(["MANAGER", "KITCHEN"], { message: "Elegí un rol válido." }),
});

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1, "Falta el nombre.").max(60, "El nombre es demasiado largo."),
    role: z.enum(["MANAGER", "KITCHEN"], { message: "Elegí un rol válido." }),
    active: z.boolean(),
    password: z
      .string()
      .min(PASSWORD_MIN, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`)
      .max(PASSWORD_MAX, `La contraseña no puede pasar de ${PASSWORD_MAX} caracteres.`),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "No hay nada para cambiar.");

type UserRow = {
  id: string;
  name: string | null;
  username: string;
  role: UserRole;
  active: boolean;
  createdAt: Date;
};

const SELECT = { id: true, name: true, username: true, role: true, active: true, createdAt: true } as const;

function toDTO(u: UserRow): UserDTO {
  return { ...u, createdAt: u.createdAt.toISOString() };
}

export async function listUsers(tenantId: string): Promise<UserDTO[]> {
  const rows = await prisma.user.findMany({
    where: { tenantId },
    select: SELECT,
    orderBy: [{ active: "desc" }, { role: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toDTO);
}

const labelOf = (u: { name: string | null; username: string }) =>
  u.name ? `${u.name} (${u.username})` : u.username;

export async function createUser(
  tenantId: string,
  input: z.infer<typeof createUserSchema>,
  actor: Actor
): Promise<UserDTO> {
  // El usuario es único en TODO Blend (así se entra sin escribir el local), por eso se busca
  // sin filtrar por tenant. Mismo mensaje exista donde exista.
  const taken = await prisma.user.findFirst({
    where: { username: { equals: input.username, mode: "insensitive" } },
    select: { id: true },
  });
  if (taken) throw new UserError("Ese usuario ya está en uso. Probá con otro.", 409);

  const passwordHash = await bcrypt.hash(input.password, 10);
  try {
    // El alta y su registro de auditoría van juntos: o quedan los dos o ninguno.
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.user.create({
        data: {
          tenantId,
          name: input.name,
          username: input.username,
          passwordHash,
          role: input.role,
        },
        select: SELECT,
      });
      await recordAudit(tx, {
        tenantId,
        actor,
        action: "USER_CREATED",
        entityType: "USER",
        entityId: row.id,
        entityLabel: labelOf(row),
        after: { role: row.role, name: row.name },
      });
      return row;
    });
    return toDTO(created);
  } catch (err) {
    // Dos altas simultáneas con el mismo usuario: gana una, la otra cae acá.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new UserError("Ese usuario ya está en uso. Probá con otro.", 409);
    }
    throw err;
  }
}

// Cambia nombre, rol, estado o contraseña de un usuario DEL MISMO local. `actorUsername` es
// quien hace el cambio (sale de la sesión, no del navegador).
//
// Reglas:
//  - Cada cambio queda en la auditoría (quién, qué, valor anterior y nuevo), sin guardar nunca
//    contraseñas, en la misma transacción que el cambio.
//  - Nadie cambia su propio rol ni se desactiva: se lo pide a otro gerente. Evita que un
//    gerente se deje afuera por error.
//  - El local nunca se queda sin gerente activo (aunque cambien dos al mismo tiempo: la
//    comprobación corre dentro de una transacción que bloquea al local).
//  - El rol y el estado no viajan en la cookie, así que el cambio rige apenas vence la
//    caché del middleware (hasta 30 s), sin que el usuario tenga que volver a entrar.
export async function updateUser(
  tenantId: string,
  userId: string,
  actor: Actor,
  input: z.infer<typeof updateUserSchema>
): Promise<UserDTO> {
  const passwordHash = input.password ? await bcrypt.hash(input.password, 10) : undefined;

  return prisma.$transaction(async (tx) => {
    // Serializa los cambios de usuarios de ESTE local: sin esto, dos gerentes que se bajan
    // el uno al otro a la vez podrían dejar al local sin ninguno.
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`;

    const target = await tx.user.findFirst({ where: { id: userId, tenantId }, select: SELECT });
    if (!target) throw new UserError("El usuario no existe.", 404);

    const isSelf = target.username === actor.username;
    const newRole = input.role ?? target.role;
    const newActive = input.active ?? target.active;

    if (isSelf && (newRole !== target.role || newActive !== target.active)) {
      throw new UserError(
        "No podés cambiar tu propio rol ni desactivar tu cuenta. Pedíselo a otro gerente.",
        409
      );
    }

    const losesManager =
      target.role === "MANAGER" && target.active && (newRole !== "MANAGER" || !newActive);
    if (losesManager) {
      const others = await tx.user.count({
        where: { tenantId, role: "MANAGER", active: true, id: { not: target.id } },
      });
      if (others === 0) {
        throw new UserError(
          "El local tiene que tener al menos un gerente activo. Primero asigná a otro gerente.",
          409
        );
      }
    }

    const updated = await tx.user.update({
      where: { id: target.id },
      data: {
        name: input.name,
        role: input.role,
        active: input.active,
        passwordHash,
      },
      select: SELECT,
    });

    const base = {
      tenantId,
      actor,
      entityType: "USER" as const,
      entityId: target.id,
      entityLabel: labelOf(updated),
    };
    if (updated.name !== target.name) {
      await recordAudit(tx, { ...base, action: "USER_NAME", before: { name: target.name }, after: { name: updated.name } });
    }
    if (updated.role !== target.role) {
      await recordAudit(tx, { ...base, action: "USER_ROLE", before: { role: target.role }, after: { role: updated.role } });
    }
    if (updated.active !== target.active) {
      await recordAudit(tx, { ...base, action: "USER_ACTIVE", before: { active: target.active }, after: { active: updated.active } });
    }
    if (passwordHash) {
      await recordAudit(tx, { ...base, action: "USER_PASSWORD" });
    }
    return toDTO(updated);
  });
}
