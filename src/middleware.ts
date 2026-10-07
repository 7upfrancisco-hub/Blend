import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  createSessionToken,
  verifySessionToken,
  verifySuperAdminSessionToken,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  SUPERADMIN_SESSION_COOKIE,
} from "@/lib/auth";
import { TENANT_HEADER, USER_HEADER } from "@/lib/tenant";

export const config = {
  matcher: [
    "/admin/:path*",
    "/inicio",
    "/comanda/:path*",
    "/api/admin/:path*",
    "/api/orders/:path*",
    "/blend-admin/:path*",
    "/api/blend-admin/:path*",
  ],
};

// Local desactivado desde /blend-admin: su sesión deja de servir. El middleware
// corre en Edge y no puede usar Prisma, así que le pregunta a una ruta interna
// (con AUTH_SECRET como clave) y guarda la respuesta 30 s por instancia — la
// comanda consulta cada pocos segundos y no hace falta preguntar en cada una.
// Si la consulta falla, se deja pasar (fail-open): un problema nuestro no debe
// cortarle el servicio a un local en plena atención.
const ACTIVE_TTL_MS = 30_000;
const activeCache = new Map<string, { active: boolean; at: number }>();

async function isTenantActive(tenantId: string, origin: string): Promise<boolean> {
  const hit = activeCache.get(tenantId);
  if (hit && Date.now() - hit.at < ACTIVE_TTL_MS) return hit.active;
  try {
    const res = await fetch(
      `${origin}/api/internal/tenant-active?id=${encodeURIComponent(tenantId)}`,
      {
        headers: { "x-internal-key": process.env.AUTH_SECRET ?? "" },
        cache: "no-store",
      }
    );
    if (!res.ok) return true;
    const { active } = (await res.json()) as { active: boolean };
    activeCache.set(tenantId, { active, at: Date.now() });
    return active;
  } catch {
    return true;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // El panel de super-admin de Blend (Fase 26c) es un sistema de auth
  // totalmente aparte del de cada tenant: cookie propia, sin tenantId, sin
  // relación con /login ni con la tabla User. Se resuelve primero y termina
  // acá — nunca cae al chequeo de sesión de tenant de abajo.
  if (pathname.startsWith("/blend-admin") || pathname.startsWith("/api/blend-admin")) {
    const isLoginRoute =
      pathname === "/blend-admin/login" || pathname === "/api/blend-admin/login";
    // El logout tiene que poder correr SIN sesión válida: si la cookie ya
    // está vencida o corrompida, el usuario sigue queriendo poder limpiarla
    // (y el logout no expone nada, solo la borra) — antes quedaba atrás del
    // 401 de acá y nunca llegaba a la route handler que la borra de verdad.
    const isLogoutRoute = pathname === "/api/blend-admin/logout";
    if (isLoginRoute || isLogoutRoute) return NextResponse.next();

    const token = request.cookies.get(SUPERADMIN_SESSION_COOKIE)?.value;
    const session = token ? await verifySuperAdminSessionToken(token) : null;
    if (!session) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "No autorizado." }, { status: 401 });
      }
      const loginUrl = new URL("/blend-admin/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // El seguimiento público de un pedido puntual (GET /api/orders/<id>, id no
  // adivinable) queda abierto. El listado GET /api/orders (sin id) sigue
  // protegido: expone PII de todos los clientes. La creación pública de
  // pedidos vive en /api/<tenant>/orders (Fase 26b-3), fuera del matcher de
  // este middleware — no pasa por acá.
  const isPublicOrderLookup =
    request.method === "GET" && /^\/api\/orders\/[^/]+$/.test(pathname);
  // Activar/desactivar notificaciones push desde /pedido/[id] (Fase 30):
  // mismo modelo de confianza que el lookup de arriba (id-cuid no adivinable
  // como token), pero con un segmento extra en el path.
  const isPublicPushSubscribe =
    (request.method === "POST" || request.method === "DELETE") &&
    /^\/api\/orders\/[^/]+\/push-subscribe$/.test(pathname);

  if (isPublicOrderLookup || isPublicPushSubscribe) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "No autorizado." },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (!(await isTenantActive(session.tenantId, request.nextUrl.origin))) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Este local está desactivado. Contactá a Blend." },
        { status: 403 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("disabled", "1");
    const response = NextResponse.redirect(loginUrl);
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }

  // Propaga el tenant de la sesión a la route handler vía un header interno
  // (Fase 26b). Primero se borra cualquier valor que haya mandado el propio
  // cliente, para que nadie pueda falsear su tenant seteando el header a
  // mano — el único que lo escribe es este middleware, después de validar
  // la firma del JWT.
  const headers = new Headers(request.headers);
  headers.delete(TENANT_HEADER);
  headers.set(TENANT_HEADER, session.tenantId);
  // Igual con el usuario: sale de la sesión firmada, nunca de lo que mande el cliente.
  headers.delete(USER_HEADER);
  headers.set(USER_HEADER, encodeURIComponent(session.sub));
  const response = NextResponse.next({ request: { headers } });

  // Renovación con el uso: si la sesión se emitió hace más de una hora, se
  // emite una nueva por otros 7 días. La comanda consulta cada pocos segundos,
  // así que una comanda abierta nunca llega a vencer; la contraseña solo se
  // vuelve a pedir tras 7 días sin usar el panel. (Cada hora y no en cada
  // request, para no firmar un token nuevo en cada consulta.)
  const ageSeconds = Math.floor(Date.now() / 1000) - (session.iat ?? 0);
  if (ageSeconds > SESSION_RENEW_AFTER_SECONDS) {
    const fresh = await createSessionToken({
      sub: session.sub,
      tenantId: session.tenantId,
    });
    response.cookies.set(SESSION_COOKIE, fresh, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }
  return response;
}
