"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { apiFetch } from "@/lib/api-client";
import LogoutButton from "@/components/LogoutButton";
import BlendLogo from "@/components/BlendLogo";

const LINKS = [
  { href: "/blend-admin", label: "Dashboard" },
  { href: "/blend-admin/clientes", label: "Clientes" },
  { href: "/blend-admin/facturacion", label: "Facturación" },
  { href: "/blend-admin/integraciones", label: "Integraciones" },
  { href: "/blend-admin/mensajes", label: "Mensajes" },
];

// Header del panel de super-admin (Fase 26c/27) — deliberadamente distinto
// del AdminHeader de cada tenant (navy en vez de blanco+rojo) para que se
// note a simple vista que estás en "modo Blend", no en el panel de un local.
export default function BlendAdminHeader() {
  const pathname = usePathname();
  // Mensajes de locales sin leer (badge en "Mensajes").
  const [unreadChat, setUnreadChat] = useState(0);
  // Integraciones pedidas por los locales que esperan confirmación (badge en "Integraciones").
  const [pendingIntegrations, setPendingIntegrations] = useState(0);

  useEffect(() => {
    function refresh() {
      if (document.visibilityState !== "visible") return;
      apiFetch<{ chat: number; integrations: number }>("/api/blend-admin/inbox")
        .then((r) => {
          setUnreadChat(r.chat);
          setPendingIntegrations(r.integrations);
        })
        .catch(() => {});
    }
    refresh();
    const id = setInterval(refresh, 20_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pathname]);

  return (
    <header className="border-b border-navy-800 bg-navy-900">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
        <div className="flex items-baseline gap-2">
          <Link
            href="/blend-admin"
            aria-label="Blend — ir al dashboard"
          >
            <BlendLogo className="text-2xl" inverted />
          </Link>
          <span className="text-sm text-navy-200">Super-admin</span>
        </div>
        <div className="flex flex-wrap items-center gap-1 text-sm">
          {LINKS.map((link) => {
            const active =
              link.href === "/blend-admin"
                ? pathname === "/blend-admin"
                : pathname.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={
                  "rounded-lg px-3 py-2 font-medium transition " +
                  (active
                    ? "bg-white text-navy-900"
                    : "text-navy-100 hover:bg-navy-800")
                }
              >
                {link.label}
                {link.href === "/blend-admin/mensajes" && unreadChat > 0 && (
                  <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white">
                    {unreadChat > 9 ? "9+" : unreadChat}
                  </span>
                )}
                {link.href === "/blend-admin/integraciones" && pendingIntegrations > 0 && (
                  <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white">
                    {pendingIntegrations > 9 ? "9+" : pendingIntegrations}
                  </span>
                )}
              </Link>
            );
          })}
          <LogoutButton
            endpoint="/api/blend-admin/logout"
            redirectTo="/blend-admin/login"
            className="rounded-lg px-3 py-2 font-medium text-navy-100 hover:bg-navy-800 hover:text-white"
          />
        </div>
      </div>
    </header>
  );
}
