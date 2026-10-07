// Contexto de tenant para las rutas protegidas (Fase 26b). middleware.ts ya
// validó la sesión y resolvió el tenant; acá solo se define el nombre del
// header por el que viaja (para no repetirlo hardcodeado en dos archivos) y
// un helper para leerlo del lado de la route handler.
export const TENANT_HEADER = "x-tenant-id";
// Usuario de la sesión (login), para dejar constancia de quién hizo un cambio.
export const USER_HEADER = "x-user-name";

// Lee el tenantId que middleware.ts puso en el request. Si no está (no
// debería pasar nunca en una ruta cubierta por el matcher de
// middleware.ts), tira: es un bug de configuración, no un caso de negocio a
// manejar con un 4xx silencioso.
export function requireTenantId(request: Request): string {
  const tenantId = request.headers.get(TENANT_HEADER);
  if (!tenantId) {
    throw new Error(
      "Falta el contexto de tenant en el request — ¿la ruta no está cubierta por el matcher de middleware.ts?"
    );
  }
  return tenantId;
}

// Login de quien hace el request (lo pone middleware.ts tras validar la sesión).
export function getUserName(request: Request): string | null {
  const raw = request.headers.get(USER_HEADER);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
