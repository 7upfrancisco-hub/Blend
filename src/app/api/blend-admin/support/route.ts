import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Lista de conversaciones con locales: una fila por local que alguna vez
// escribió o recibió un mensaje, la más reciente primero, con sin leer.
export async function GET() {
  const [lastMessages, unread] = await Promise.all([
    prisma.supportMessage.findMany({
      distinct: ["tenantId"],
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        tenantId: true,
        body: true,
        fileName: true,
        fromBlend: true,
        createdAt: true,
        tenant: { select: { name: true, slug: true } },
      },
    }),
    prisma.supportMessage.groupBy({
      by: ["tenantId"],
      where: { fromBlend: false, readAt: null },
      _count: { _all: true },
    }),
  ]);
  const unreadByTenant = new Map(unread.map((u) => [u.tenantId, u._count._all]));

  return NextResponse.json(
    lastMessages.map((m) => ({
      tenantId: m.tenantId,
      tenantName: m.tenant.name,
      tenantSlug: m.tenant.slug,
      lastBody: m.body || (m.fileName ? `📎 ${m.fileName}` : ""),
      lastFromBlend: m.fromBlend,
      lastAt: m.createdAt.toISOString(),
      unread: unreadByTenant.get(m.tenantId) ?? 0,
    }))
  );
}
