"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// El resto de las secciones se navegan desde el tablero del dashboard.
const CONFIG_LINKS = [
  {
    href: "/admin/repartidores",
    label: "Repartidores",
    desc: "Perfiles para asignar a los envíos",
  },
  {
    href: "/admin/configuracion",
    label: "Datos del local",
    desc: "Envío, redes, horarios",
  },
  {
    href: "/admin/configuracion/metodos-pago",
    label: "Métodos de pago",
    desc: "Efectivo, Mercado Pago y transferencia",
  },
  {
    href: "/admin/zonas-envio",
    label: "Zonas de envío",
    desc: "Tarifas y áreas de cobertura por zona",
  },
  {
    href: "/admin/personalizacion",
    label: "Personalización",
    desc: "Color de marca y tipografía de la carta",
  },
  {
    href: "/admin/integraciones",
    label: "Integraciones",
    desc: "Funciones extra que se suman a tu factura",
  },
  {
    href: "/admin/configuracion/usuarios",
    label: "Usuarios y roles",
    desc: "Gerentes y cocina de tu local",
  },
  {
    href: "/admin/auditoria",
    label: "Auditoría",
    desc: "Quién hizo cada cosa en el local",
  },
  {
    href: "/admin/facturacion",
    label: "Mis facturas",
    desc: "Tu plan de Blend, facturas y pagos",
  },
];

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
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const dashboardActive = pathname === "/admin";
  const configActive = CONFIG_LINKS.some((link) =>
    pathname.startsWith(link.href)
  );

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
      <div className="relative" ref={ref}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={
            "rounded-lg px-3 py-2 text-sm font-medium transition " +
            (configActive
              ? "bg-brand-600 text-white"
              : "text-neutral-600 hover:bg-brand-50 hover:text-brand-700")
          }
        >
          Configuración
        </button>
        {open && (
          <div className="absolute right-0 top-full z-10 mt-1 w-64 rounded-xl border border-neutral-200 bg-white p-1 shadow-lg">
            {CONFIG_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="block rounded-lg px-3 py-2 transition hover:bg-brand-50"
              >
                <span className="block text-sm font-medium text-neutral-800">
                  {link.label}
                </span>
                <span className="block text-xs text-neutral-400">
                  {link.desc}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
