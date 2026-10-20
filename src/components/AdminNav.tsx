"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeConfigItem } from "@/lib/config-nav";

// `showConfig` es false para la cocina: Configuración es del gerente. `showMenu` es solo de la
// cocina: sus accesos a Menú operativo (marcar agotados) y a Clientes (buscar y contactar); el
// gerente tiene la carta y los clientes completos en el Dashboard.
export default function AdminNav({
  showConfig = true,
  showMenu = false,
}: {
  showConfig?: boolean;
  showMenu?: boolean;
}) {
  const pathname = usePathname();
  const dashboardActive = pathname === "/admin";
  const configActive = activeConfigItem(pathname) !== null;

  return (
    <div className="flex flex-wrap gap-1">
      <Link
        href="/admin"
        className={
          "rounded-lg px-3 py-2 text-sm font-medium transition " +
          (dashboardActive
            ? "bg-brand-600 text-white"
            : "text-neutral-600 hover:bg-brand-50 hover:text-brand-700")
        }
      >
        Dashboard
      </Link>
      {showMenu && (
        <Link
          href="/admin/menu-operativo"
          className={
            "rounded-lg px-3 py-2 text-sm font-medium transition " +
            (pathname === "/admin/menu-operativo"
              ? "bg-brand-600 text-white"
              : "text-neutral-600 hover:bg-brand-50 hover:text-brand-700")
          }
        >
          Menú operativo
        </Link>
      )}
      {showMenu && (
        <Link
          href="/admin/clientes"
          className={
            "rounded-lg px-3 py-2 text-sm font-medium transition " +
            (pathname === "/admin/clientes"
              ? "bg-brand-600 text-white"
              : "text-neutral-600 hover:bg-brand-50 hover:text-brand-700")
          }
        >
          Clientes
        </Link>
      )}
      {showConfig && (
        <Link
          href="/admin/configuracion"
          aria-current={configActive ? "page" : undefined}
          className={
            "rounded-lg px-3 py-2 text-sm font-medium transition " +
            (configActive
              ? "bg-brand-600 text-white"
              : "text-neutral-600 hover:bg-brand-50 hover:text-brand-700")
          }
        >
          Configuración
        </Link>
      )}
    </div>
  );
}
