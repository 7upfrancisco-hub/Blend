export class ApiError extends Error {}

// Si el panel recibe "no autorizado" (sesión vencida) o "local desactivado",
// manda al login en vez de dejar la pantalla congelada con un cartelito. La
// sesión se renueva sola mientras se usa el panel, así que esto solo pasa tras
// 7 días sin uso (o si Blend desactivó el local). Solo actúa en las pantallas
// privadas: las públicas (carta, checkout, seguimiento) nunca reciben 401/403.
let redirectingToLogin = false;

// `code` lo manda el servidor (middleware.ts) cuando la sesión deja de servir por un motivo
// puntual. Un 403 SIN código es "no tenés permiso para esto" (roles y permisos): la pantalla
// muestra el error pero NO se expulsa a nadie al login, porque la sesión sigue siendo válida.
function redirectToLoginIfNeeded(status: number, code?: string) {
  if (typeof window === "undefined" || redirectingToLogin) return;
  if (status !== 401 && status !== 403) return;
  if (status === 403 && code !== "tenant_disabled") return;

  const path = window.location.pathname;
  const here = encodeURIComponent(path + window.location.search);

  if (path.startsWith("/blend-admin")) {
    if (path.startsWith("/blend-admin/login")) return;
    redirectingToLogin = true;
    window.location.href = `/blend-admin/login?next=${here}`;
    return;
  }
  if (path.startsWith("/admin") || path.startsWith("/comanda") || path.startsWith("/inicio")) {
    redirectingToLogin = true;
    window.location.href =
      code === "tenant_disabled"
        ? "/login?disabled=1"
        : code === "user_disabled"
          ? "/login?disabled=user"
          : `/login?next=${here}&expired=1`;
  }
}

export async function apiFetch<T>(
  input: string,
  init?: RequestInit
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(input, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch {
    throw new ApiError("No se pudo conectar con el servidor.");
  }

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    redirectToLoginIfNeeded(res.status, data?.code);
    throw new ApiError(data?.error ?? `Error inesperado (${res.status}).`);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}
