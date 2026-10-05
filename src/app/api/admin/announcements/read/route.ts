import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { announcementsWhere } from "@/lib/inbox";

export const dynamic = "force-dynamic";

// Marca como leídos todos los avisos de este local (al abrir la campanita).
export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const where = await announcementsWhere(tenantId);
  if (!where) return NextResponse.json({ ok: true });

  const unread = await prisma.announcement.findMany({
    where: { ...where, reads: { none: { tenantId } } },
    select: { id: true },
  });
  if (unread.length) {
    await prisma.announcementRead.createMany({
      data: unread.map((a) => ({ announcementId: a.id, tenantId })),
      skipDuplicates: true,
    });
  }
  return NextResponse.json({ ok: true });
}
