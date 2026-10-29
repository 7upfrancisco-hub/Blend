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
import { ROLE_HEADER, TENANT_HEADER, USER_HEADER } from "@/lib/tenant";
import {
  FALLBACK_ROLE,
  SUPPORT_SUB_PREFIX,
  canAccess,
  parseRole,
  type UserRole,
} from "@/lib/permissions";

export const config = {
  matcher: [
    "/admin/:path*",
    "/inicio",
    "/comanda/:path*",
    // Vista previa del Club (se abre dentro del panel): con sesión de gerente, como /admin.
    "/vista-previa-club",
    "/api/admin/:path*",
    "/api/orders/:path*",
    "/blend-admin/:path*",
    "/api/blend-admin/:path*",
  ],
};

// Estado de la sesión, consultado a la base por una ruta interna (el middleware corre en
// Edge y no puede usar Prisma; AUTH_SECRET es la clave). Responde tres cosas:
//  - si el local sigue activo (desde /blend-admin se puede desactivar: su sesión deja de servir),
//  - si el usuario sigue activo y existe (desactivar o borrar una cuenta corta su sesión abierta),
//  - qué rol tiene AHORA (el rol no viaja en la cookie: un cambio de rol rige en la próxima
//    consulta, sin esperar a que la sesión venza).
// La respuesta se guarda 30 s por instancia: la comanda consulta cada pocos segundos y no hace
// falta preguntar en cada una. Por eso un cambio tarda hasta 30 s en aplicarse.
// Si la consulta falla, un problema nuestro no debe cortarle el servicio a un local en plena
// atención: se sigue con el último estado conocido (local, usuario y rol) o, si no hay ninguno,
// se deja pasar pero con el rol NO asumido como gerente: el más restringido que todavía deja
// operar la comanda. Esa respuesta de emergencia se guarda poco (5 s) para reintentar pronto sin
// que cada pedido espere el timeout de la consulta (8 s).
const STATE_TTL_MS = 30_000;
const FAILURE_TTL_MS = 5_000;
// Holgado a propósito: un arranque en frío del servidor más el despertar de la base pueden pasar de 4 s, y
// pasarse del tiempo manda a un gerente a «Acceso restringido» hasta el próximo intento (5 s).
const QUERY_TIMEOUT_MS = 8_000;
// Tope de entradas guardadas por instancia (una por local+usuario): si se llena, se vacía.
const CACHE_MAX_ENTRIES = 5_000;

interface SessionState {
  tenantActive: boolean;
  userActive: boolean;
  role: UserRole | null;
}

const stateCache = new Map<string, { state: SessionState; at: number; ttl: number }>();

async function getSessionState(
  tenantId: string,
  sub: string,
  origin: string
): Promise<SessionState> {
  // Soporte de Blend entrando a un local: no es un User, entra como gerente.
  const isSupport = sub.startsWith(SUPPORT_SUB_PREFIX);
  const key = `${tenantId}|${isSupport ? "support" : sub}`;
  const hit = stateCache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.state;

  try {
    const query =
      `id=${encodeURIComponent(tenantId)}` +
      (isSupport ? "" : `&username=${encodeURIComponent(sub)}`);
    const res = await fetch(`${origin}/api/internal/tenant-active?${query}`, {
      headers: { "x-internal-key": process.env.AUTH_SECRET ?? "" },
      cache: "no-store",
      // Sin límite, una consulta colgada colgaba TODOS los pedidos del local.
      signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as {
      active: boolean;
      user?: { active: boolean; role: string } | null;
    };
    const state: SessionState = isSupport
      ? { tenantActive: body.active, userActive: true, role: "MANAGER" }
      : {
          tenantActive: body.active,
          userActive: body.user?.active === true,
          role: body.user ? parseRole(body.user.role) : null,
        };
    if (stateCache.size >= CACHE_MAX_ENTRIES) stateCache.clear();
    stateCache.set(key, { state, at: Date.now(), ttl: STATE_TTL_MS });
    return state;
  } catch {
    // Con un estado anterior se sigue con ese (aunque ya esté vencido): es lo último que se sabe
    // de verdad. Sin ninguno, se deja pasar con el rol más restringido.
    const state: SessionState = hit
      ? hit.state
      : { tenantActive: true, userActive: true, role: isSupport ? "MANAGER" : FALLBACK_ROLE };
    stateCache.set(key, { state, at: Date.now(), ttl: FAILURE_TTL_MS });
    return state;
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

  const state = await getSessionState(session.tenantId, session.sub, request.nextUrl.origin);

  if (!state.tenantActive) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Este local está desactivado. Contactá a Blend.", code: "tenant_disabled" },
        { status: 403 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("disabled", "1");
    const response = NextResponse.redirect(loginUrl);
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }

  // Cuenta desactivada o borrada: la sesión deja de servir en el acto.
  if (!state.userActive) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        {
          error: "Tu usuario fue desactivado. Hablá con el gerente del local.",
          code: "user_disabled",
        },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("disabled", "user");
    const response = NextResponse.redirect(loginUrl);
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }

  // Control de acceso por rol. Es la barrera real: ocultar botones en la pantalla es solo
  // presentación. Todo lo que el rol no tenga permitido expresamente se rechaza acá, antes
  // de que corra la pantalla o la ruta (403 en la API, "Acceso restringido" en las pantallas).
  if (!canAccess(state.role, request.method, pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "No tenés permiso para hacer esto.", code: "forbidden" },
        { status: 403 }
      );
    }
    return NextResponse.redirect(new URL("/acceso-restringido", request.url));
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
  // Y el rol: sale de la base (arriba), nunca de lo que mande el cliente.
  headers.delete(ROLE_HEADER);
  if (state.role) headers.set(ROLE_HEADER, state.role);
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
