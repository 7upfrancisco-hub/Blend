export class ApiError extends Error {}

// Si el panel recibe "no autorizado" (sesión vencida) o "local desactivado",
// manda al login en vez de dejar la pantalla congelada con un cartelito. La
// sesión se renueva sola mientras se usa el panel, así que esto solo pasa tras
// 7 días sin uso (o si Blend desactivó el local). Solo actúa en las pantallas
// privadas: las públicas (carta, checkout, seguimiento) nunca reciben 401/403.
let redirectingToLogin = false;

function redirectToLoginIfNeeded(status: number) {
  if (typeof window === "undefined" || redirectingToLogin) return;
  if (status !== 401 && status !== 403) return;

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
      status === 403 ? "/login?disabled=1" : `/login?next=${here}&expired=1`;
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
    redirectToLoginIfNeeded(res.status);
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error ?? `Error inesperado (${res.status}).`);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}
