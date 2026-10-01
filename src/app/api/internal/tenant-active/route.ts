import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Uso interno de middleware.ts: el middleware corre en Edge y no puede hablar
// con la base, así que le pregunta acá si un local sigue activo (para cortar
// las sesiones de un local que el super-admin desactivó). No está en el
// matcher del middleware y exige AUTH_SECRET en el header, así que no sirve
// para que un tercero averigüe el estado de un local.
export async function GET(request: Request) {
  const secret = process.env.AUTH_SECRET;
  const sent = request.headers.get("x-internal-key") ?? "";
  const a = Buffer.from(sent);
  const b = Buffer.from(secret ?? "");
  if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Falta id." }, { status: 400 });

  const tenant = await prisma.tenant.findUnique({
    where: { id },
    select: { active: true },
  });
  return NextResponse.json({ active: tenant?.active === true });
}
