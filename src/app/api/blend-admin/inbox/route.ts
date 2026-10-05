import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Badge del header del super-admin: mensajes de locales sin leer.
export async function GET() {
  const chat = await prisma.supportMessage.count({
    where: { fromBlend: false, readAt: null },
  });
  return NextResponse.json({ chat });
}
