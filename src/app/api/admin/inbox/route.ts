import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { announcementsWhere } from "@/lib/inbox";

export const dynamic = "force-dynamic";

// Contadores para los badges de la campanita y del asistente. Los consulta el
// header cada pocos segundos, así que son solo dos conteos.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const where = await announcementsWhere(tenantId);
  if (!where) return NextResponse.json({ announcements: 0, chat: 0 });

  const [announcements, chat] = await Promise.all([
    prisma.announcement.count({
      where: { ...where, reads: { none: { tenantId } } },
    }),
    prisma.supportMessage.count({
      where: { tenantId, fromBlend: true, readAt: null },
    }),
  ]);
  return NextResponse.json({ announcements, chat });
}
