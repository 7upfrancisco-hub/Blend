import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import type { AuditEntryDTO } from "@/lib/audit-shared";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const TYPES = ["ORDER", "USER", "SETTINGS", "MENU"];

// "2026-10-19" → la medianoche de Argentina (03:00 UTC) de ese día, o null si no es una fecha.
function arDate(value: string | null, addDays = 0): Date | null {
  const m = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays, 3, 0, 0));
}

// Consulta de la auditoría del local. Solo gerente; el registro no tiene ninguna ruta de
// escritura, así que nadie puede modificarlo ni borrarlo desde la aplicación.
// Filtros: type (ORDER/USER/SETTINGS), user (login), q (texto del pedido, ej. "#12"),
// from / to (fechas AR, inclusive), cursor + limit para paginar.
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const sp = new URL(request.url).searchParams;

  const type = sp.get("type");
  const user = sp.get("user")?.trim();
  const q = sp.get("q")?.trim();
  const from = arDate(sp.get("from"));
  const to = arDate(sp.get("to"), 1);
  const cursor = sp.get("cursor");
  const take = Math.min(Math.max(Number(sp.get("limit")) || PAGE_SIZE, 1), 200);

  const where: Prisma.AuditLogWhereInput = {
    tenantId,
    ...(type && TYPES.includes(type) ? { entityType: type } : {}),
    ...(user ? { actorUsername: user } : {}),
    ...(q ? { entityLabel: { contains: q, mode: "insensitive" } } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
  };

  const rows = await prisma.auditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, take);

  // Nombre de cada persona (si el usuario todavía existe).
  const usernames = Array.from(new Set(page.map((r) => r.actorUsername)));
  const users = await prisma.user.findMany({
    where: { tenantId, username: { in: usernames } },
    select: { username: true, name: true },
  });
  const names = new Map(users.map((u) => [u.username, u.name]));

  const entries: AuditEntryDTO[] = page.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    actorUsername: r.actorUsername,
    actorName: names.get(r.actorUsername) ?? r.actorUsername,
    actorRole: r.actorRole,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    entityLabel: r.entityLabel,
    before: r.before,
    after: r.after,
    reason: r.reason,
  }));

  return NextResponse.json({
    entries,
    nextCursor: rows.length > take ? page[page.length - 1].id : null,
  });
}
