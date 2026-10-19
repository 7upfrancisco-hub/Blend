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

  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  if (!id) return NextResponse.json({ error: "Falta id." }, { status: 400 });

  const tenant = await prisma.tenant.findUnique({
    where: { id },
    select: { active: true },
  });

  // Roles y permisos: con `username` también devuelve el estado de ESE usuario, para
  // que el middleware corte la sesión de una cuenta desactivada o borrada y use el
  // rol vigente (no uno viejo guardado en la cookie). El usuario tiene que ser del
  // mismo local que la sesión: si no, se lo trata como inexistente.
  const username = params.get("username");
  if (username === null) return NextResponse.json({ active: tenant?.active === true });

  const user = await prisma.user.findUnique({
    where: { username },
    select: { tenantId: true, active: true, role: true },
  });
  const valid = user !== null && user.tenantId === id;
  return NextResponse.json({
    active: tenant?.active === true,
    user: valid ? { active: user.active, role: user.role } : null,
  });
}
