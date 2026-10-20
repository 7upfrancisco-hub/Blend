// Estructura de Configuración (menú lateral de /admin/*). Módulo puro: lo usan el menú
// lateral y la barra de arriba (para marcar Configuración como activa). Cada opción abre
// la pantalla que ya existía; acá solo se ordenan y se nombran.

export type ConfigIcon =
  | "store"
  | "palette"
  | "card"
  | "pin"
  | "truck"
  | "users"
  | "file"
  | "plug"
  | "receipt";

export interface ConfigItem {
  href: string;
  label: string;
  desc: string;
  icon: ConfigIcon;
}

export interface ConfigGroup {
  title: string;
  items: ConfigItem[];
}

export const CONFIG_GROUPS: ConfigGroup[] = [
  {
    title: "Mi local",
    items: [
      {
        href: "/admin/configuracion",
        label: "Datos del local",
        desc: "Información, redes y horarios de tu local.",
        icon: "store",
      },
      {
        href: "/admin/personalizacion",
        label: "Personalización",
        desc: "Colores y tipografía de tu carta.",
        icon: "palette",
      },
    ],
  },
  {
    title: "Pedidos y entregas",
    items: [
      {
        href: "/admin/configuracion/metodos-pago",
        label: "Métodos de pago",
        desc: "Medios de pago que aceptás.",
        icon: "card",
      },
      {
        href: "/admin/zonas-envio",
        label: "Zonas de envío",
        desc: "Áreas de cobertura y tarifas de entrega.",
        icon: "pin",
      },
      {
        href: "/admin/repartidores",
        label: "Repartidores",
        desc: "Perfiles para asignar a tus envíos.",
        icon: "truck",
      },
    ],
  },
  {
    title: "Equipo y accesos",
    items: [
      {
        href: "/admin/configuracion/usuarios",
        label: "Usuarios y roles",
        desc: "Administrá los accesos de tu equipo.",
        icon: "users",
      },
      {
        href: "/admin/auditoria",
        label: "Auditoría",
        desc: "Consultá quién realizó cada acción.",
        icon: "file",
      },
    ],
  },
  {
    title: "Mi cuenta Blend",
    items: [
      {
        href: "/admin/integraciones",
        label: "Integraciones",
        desc: "Conexiones y funciones adicionales para tu local.",
        icon: "plug",
      },
      {
        href: "/admin/facturacion",
        label: "Mi plan y facturas",
        desc: "Tu plan de Blend, facturas y pagos.",
        icon: "receipt",
      },
    ],
  },
];

export const CONFIG_ITEMS: ConfigItem[] = CONFIG_GROUPS.flatMap((g) => g.items);

// Opción a la que corresponde una dirección: la más específica que coincida
// (/admin/configuracion también es el comienzo de /admin/configuracion/usuarios).
export function activeConfigItem(pathname: string): ConfigItem | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  let best: ConfigItem | null = null;
  for (const item of CONFIG_ITEMS) {
    if (path === item.href || path.startsWith(item.href + "/")) {
      if (!best || item.href.length > best.href.length) best = item;
    }
  }
  return best;
}
