import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { createSuperAdminSessionToken, SUPERADMIN_SESSION_COOKIE } from "@/lib/auth";
import {
  clearLimit,
  clientIp,
  isBlocked,
  recordFailure,
  rlKey,
  tooManyRequests,
} from "@/lib/rate-limit";

// Intentos fallidos por IP en la ventana (el super-admin es una sola cuenta,
// así que se cuenta por IP: quien insiste queda frenado sin trabar a nadie más).
const MAX_FAILS = 5;
const WINDOW_SECONDS = 15 * 60;

interface LoginBody {
  username?: string;
  password?: string;
}

// Login del super-admin de Blend (Fase 26c) — sistema aparte del login de
// cada tenant (POST /api/auth/login). Valida contra ADMIN_USERNAME/
// ADMIN_PASSWORD_HASH (env vars), las mismas de siempre desde antes de la
// Fase 26b, reservadas para esto justamente para no mezclarse con la tabla
// `User` de los tenants.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as LoginBody;

  const expectedUsername = process.env.ADMIN_USERNAME;
  const expectedHash = process.env.ADMIN_PASSWORD_HASH;

  if (!expectedUsername || !expectedHash) {
    return NextResponse.json(
      { error: "El servidor no tiene configurado el super-admin." },
      { status: 500 }
    );
  }

  const failKey = rlKey("sa-login", clientIp(request));
  const blocked = await isBlocked(failKey, MAX_FAILS);
  if (!blocked.ok) {
    return tooManyRequests("Demasiados intentos fallidos.", blocked.retryAfterSeconds);
  }

  // bcrypt.compare SIEMPRE corre, haya acertado el usuario o no — con `||`
  // de corto circuito (como estaba antes), un usuario incorrecto devolvía el
  // 401 sin llamar a bcrypt, mucho más rápido que una contraseña incorrecta
  // con el usuario bien. Esa diferencia de tiempo es un canal lateral real
  // para adivinar el usuario del super-admin a fuerza bruta. Si el usuario
  // no coincide, se compara igual contra un hash cualquiera (el mismo
  // `expectedHash`) solo para gastar el mismo tiempo, y después se descarta
  // el resultado.
  const usernameOk = !!body.username && body.username === expectedUsername;
  const passwordOk = !!body.password && (await bcrypt.compare(body.password, expectedHash));
  if (!usernameOk || !passwordOk) {
    await recordFailure(failKey, WINDOW_SECONDS);
    return NextResponse.json(
      { error: "Usuario o contraseña incorrectos." },
      { status: 401 }
    );
  }

  // `usernameOk` ya garantizó que body.username === expectedUsername; se usa
  // expectedUsername acá porque TS no re-angosta el tipo de body.username a
  // través de ese booleano.
  await clearLimit(failKey);
  const token = await createSuperAdminSessionToken({ sub: expectedUsername });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SUPERADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return response;
}
