import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { announcementsWhere } from "@/lib/inbox";

export const dynamic = "force-dynamic";

// Avisos de Blend para este local, del más nuevo al más viejo, con si ya los
// leyó. Solo lectura: los avisos los escribe el super-admin.
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const where = await announcementsWhere(tenantId);
  if (!where) return NextResponse.json([]);

  const rows = await prisma.announcement.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      body: true,
      createdAt: true,
      reads: { where: { tenantId }, select: { announcementId: true } },
    },
  });

  return NextResponse.json(
    rows.map((a) => ({
      id: a.id,
      body: a.body,
      createdAt: a.createdAt.toISOString(),
      read: a.reads.length > 0,
    }))
  );
}
