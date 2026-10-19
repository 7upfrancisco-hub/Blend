import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from "@/lib/auth";
import {
  clearLimit,
  clientIp,
  isBlocked,
  recordFailure,
  rlKey,
  tooManyRequests,
} from "@/lib/rate-limit";

interface LoginBody {
  username?: string;
  password?: string;
}

// Intentos fallidos permitidos en la ventana. Se cuentan POR USUARIO + IP (y
// también por IP sola, con un tope mayor): así quien insiste desde una IP queda
// frenado, pero nadie de afuera puede dejar sin entrar al personal de un local
// bloqueando su usuario — el personal entra desde otra IP sin problema.
const MAX_FAILS_PER_USER_IP = 5;
const MAX_FAILS_PER_IP = 30;
const WINDOW_SECONDS = 15 * 60;

// Login de un local (tenant), Fase 26b: valida contra la tabla `User`, ya no
// contra ADMIN_USERNAME/ADMIN_PASSWORD_HASH. Esas env vars quedan
// reservadas para el login del super-admin de Blend (panel aparte, Fase
// 26c) — no se tocan ni se leen acá, para no mezclar los dos sistemas.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as LoginBody;

  const ip = clientIp(request);
  const userKey = rlKey("login", ip, (body.username ?? "").trim().toLowerCase());
  const ipKey = rlKey("login-ip", ip);

  const [byUser, byIp] = await Promise.all([
    isBlocked(userKey, MAX_FAILS_PER_USER_IP),
    isBlocked(ipKey, MAX_FAILS_PER_IP),
  ]);
  if (!byUser.ok || !byIp.ok) {
    return tooManyRequests(
      "Demasiados intentos fallidos.",
      Math.max(byUser.retryAfterSeconds, byIp.retryAfterSeconds)
    );
  }

  async function wrongCredentials() {
    await Promise.all([
      recordFailure(userKey, WINDOW_SECONDS),
      recordFailure(ipKey, WINDOW_SECONDS),
    ]);
    return NextResponse.json(
      { error: "Usuario o contraseña incorrectos." },
      { status: 401 }
    );
  }

  if (!body.username || !body.password) return wrongCredentials();

  // Los usuarios nuevos se guardan en minúsculas ("Ana" y "ana" son la misma cuenta); los
  // anteriores pueden tener mayúsculas, así que primero se busca tal cual se escribió.
  const typed = body.username.trim();
  const include = { tenant: { select: { active: true } } } as const;
  const user =
    (await prisma.user.findUnique({ where: { username: body.username }, include })) ??
    (typed.toLowerCase() !== body.username
      ? await prisma.user.findUnique({ where: { username: typed.toLowerCase() }, include })
      : null);

  if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
    return wrongCredentials();
  }

  // Recién después de validar la contraseña (así no se puede averiguar qué
  // usuarios existen o están desactivados sin conocerla).
  if (!user.tenant.active) {
    return NextResponse.json(
      { error: "Este local está desactivado. Contactá a Blend." },
      { status: 403 }
    );
  }

  // Cuenta desactivada por el gerente (también después de validar la contraseña, por lo mismo).
  if (!user.active) {
    return NextResponse.json(
      { error: "Tu usuario fue desactivado. Hablá con el gerente del local." },
      { status: 403 }
    );
  }

  // Entró bien: se borra el contador de fallos de este usuario desde esta IP
  // (el de la IP sola no, para que un atacante no lo resetee con una cuenta propia).
  await clearLimit(userKey);

  const token = await createSessionToken({
    sub: user.username,
    tenantId: user.tenantId,
  });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
