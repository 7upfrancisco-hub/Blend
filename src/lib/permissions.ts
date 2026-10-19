// Permisos por rol (roles y permisos, etapa 1). Módulo puro y sin Prisma: lo usa
// middleware.ts (Edge) para decidir, ANTES de que corra cualquier pantalla o ruta,
// si el rol de la sesión puede entrar.
//
// Regla de diseño: lo que no está permitido está denegado. El gerente puede todo
// lo que ya podía (no cambia nada para Rowlys ni Marbet); la cocina solo entra a
// lo que figura en las listas de abajo, así una sección nueva queda cerrada para
// ella hasta que alguien la habilite a propósito.

export type UserRole = "MANAGER" | "KITCHEN";

export const ROLE_LABELS: Record<UserRole, string> = {
  MANAGER: "Gerente",
  KITCHEN: "Cocina",
};

export function parseRole(value: unknown): UserRole | null {
  return value === "MANAGER" || value === "KITCHEN" ? value : null;
}

// Soporte de Blend entrando a un local desde /blend-admin (sub "blend-support:…"):
// no es un User de la base, entra con los permisos del gerente.
export const SUPPORT_SUB_PREFIX = "blend-support:";

// Rol que se usa cuando no se puede averiguar el real (la consulta interna falló y
// no hay un valor guardado): el más restringido que todavía deja trabajar la
// comanda. Un fallo nuestro no le corta el servicio al local, pero tampoco regala
// permisos de gerente.
export const FALLBACK_ROLE: UserRole = "KITCHEN";

interface Rule {
  path: RegExp;
  methods: readonly string[];
}

// Pantallas que puede abrir la cocina: la comanda, /inicio y el dashboard de cocina (/admin
// a secas; ahí la página muestra la versión de cocina, sin números del negocio).
const KITCHEN_PAGES: readonly RegExp[] = [
  /^\/comanda(\/.*)?$/,
  /^\/inicio\/?$/,
  /^\/admin\/?$/,
  /^\/admin\/menu-operativo\/?$/,
  // Clientes: la misma dirección que el gerente, pero la página muestra la versión de atención
  // (buscar y contactar). Solo esa dirección exacta: el resto de la API de clientes sigue cerrada.
  /^\/admin\/clientes\/?$/,
];

// Rutas de la API que puede usar la cocina: lo que la comanda y su dashboard necesitan.
// Quedan afuera a propósito: clientes, reportes, historial, stock, productos, cupones,
// descuentos, facturación, marketing, integraciones y usuarios.
// Tres de estas rutas están abiertas SOLO en parte y recortan lo que devuelven o aceptan
// según el rol (ver cada una): /api/admin/metrics (sin facturación ni "a cobrar"),
// /api/admin/settings (solo abrir/pausar local, canales y demora) y /api/orders (los
// pedidos terminados, solo los de hoy).
const KITCHEN_API: readonly Rule[] = [
  { path: /^\/api\/admin\/orders\/?$/, methods: ["POST"] },
  { path: /^\/api\/admin\/orders\/[^/]+\/?$/, methods: ["PATCH"] },
  { path: /^\/api\/admin\/orders\/[^/]+\/items\/?$/, methods: ["POST"] },
  { path: /^\/api\/orders\/?$/, methods: ["GET"] },
  { path: /^\/api\/admin\/settings\/?$/, methods: ["GET", "PATCH"] },
  { path: /^\/api\/admin\/metrics\/?$/, methods: ["GET"] },
  { path: /^\/api\/admin\/me\/?$/, methods: ["GET"] },
  { path: /^\/api\/admin\/kitchen-summary\/?$/, methods: ["GET"] },
  // Búsqueda de clientes para atención (sin cifras comerciales ni listado completo).
  { path: /^\/api\/admin\/customers-lookup\/?$/, methods: ["GET"] },
  // Menú operativo: marcar productos y adicionales como disponibles o agotados (solo eso).
  { path: /^\/api\/admin\/menu-availability\/?$/, methods: ["GET", "PATCH"] },
  { path: /^\/api\/admin\/drivers\/?$/, methods: ["GET"] },
  { path: /^\/api\/admin\/menu\/?$/, methods: ["GET"] },
  { path: /^\/api\/admin\/print\/sign\/?$/, methods: ["GET", "POST"] },
];

// ¿Puede este rol hacer este método sobre esta ruta? `role` null = rol
// desconocido: se deniega todo.
export function canAccess(role: UserRole | null, method: string, pathname: string): boolean {
  if (role === "MANAGER") return true;
  if (role !== "KITCHEN") return false;

  if (pathname.startsWith("/api/")) {
    const m = method.toUpperCase();
    return KITCHEN_API.some((r) => r.path.test(pathname) && r.methods.includes(m));
  }
  return KITCHEN_PAGES.some((re) => re.test(pathname));
}

// Campos de la configuración del local que la cocina puede cambiar desde la comanda: abrir
// o cerrar el local, pausar canales y ajustar la demora. Cualquier otro campo (precios,
// medios de pago, nombre, diseño de la carta...) es del gerente.
export const KITCHEN_SETTINGS_FIELDS = [
  "storeOpen",
  "deliveryEnabled",
  "pickupEnabled",
  "prepTimeDeliveryMinutes",
  "prepTimePickupMinutes",
] as const;

// A dónde mandar a quien intenta abrir algo que no puede.
export function homePathFor(role: UserRole | null): string {
  return role === "MANAGER" ? "/inicio" : "/comanda";
}
