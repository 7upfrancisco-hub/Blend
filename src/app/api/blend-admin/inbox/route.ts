import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Badges del header del super-admin: mensajes de locales sin leer e
// integraciones pedidas que esperan confirmación.
export async function GET() {
  const [chat, integrations] = await Promise.all([
    prisma.supportMessage.count({ where: { fromBlend: false, readAt: null } }),
    prisma.tenantIntegration.count({ where: { status: "REQUESTED" } }),
  ]);
  return NextResponse.json({ chat, integrations });
}
