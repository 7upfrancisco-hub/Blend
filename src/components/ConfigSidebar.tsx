"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CONFIG_GROUPS,
  activeConfigItem,
  type ConfigIcon,
  type ConfigItem,
} from "@/lib/config-nav";

// Menú lateral de Configuración (computadora) y selector compacto (celular).
//
// Computadora: queda fijo a la izquierda de la pantalla que se abre. Se puede dejar
// abierto (con nombres) o contraído (solo íconos, una tira angosta). Contraído, al pasar el
// cursor (o al llegar con el teclado) se despliega POR ENCIMA del contenido sin
// moverlo; el botón de arriba lo deja fijo abierto o lo contrae. Lo elegido se recuerda en
// este navegador.
// Celular: una barra con la opción actual que despliega la lista de opciones hacia abajo.

const STORAGE_KEY = "blend.configNav.pinned";
const WIDTH_OPEN = 248;
const WIDTH_RAIL = 56;

function Icon({ name }: { name: ConfigIcon }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "shrink-0",
  };
  switch (name) {
    case "store":
      return (
        <svg {...common}>
          <path d="M4 9l1.2-5h13.6L20 9" />
          <path d="M4 9a2.7 2.7 0 005.3 0 2.7 2.7 0 005.4 0A2.7 2.7 0 0020 9" />
          <path d="M5 12v8h14v-8" />
          <path d="M10 20v-4h4v4" />
        </svg>
      );
    case "palette":
      return (
        <svg {...common}>
          <path d="M12 3a9 9 0 100 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.3-.5-.8-.5-1.2 0-1.1.9-2 2-2h2.3A3.7 3.7 0 0021 10.8C21 6.5 17 3 12 3z" />
          <circle cx="7.5" cy="11" r="1" />
          <circle cx="10" cy="7" r="1" />
          <circle cx="15" cy="7" r="1" />
        </svg>
      );
    case "card":
      return (
        <svg {...common}>
          <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
          <path d="M2.5 10h19" />
          <path d="M6 15h4" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M12 21s-7-6.2-7-11.2a7 7 0 0114 0C19 14.8 12 21 12 21z" />
          <circle cx="12" cy="9.8" r="2.5" />
        </svg>
      );
    case "truck":
      return (
        <svg {...common}>
          <path d="M2.5 6.5h11v10h-11z" />
          <path d="M13.5 9.5h4l3.5 3.5v3.5h-7.5" />
          <circle cx="7" cy="17.5" r="1.8" />
          <circle cx="17" cy="17.5" r="1.8" />
        </svg>
      );
    case "users":
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
          <circle cx="17.5" cy="9" r="2.5" />
          <path d="M17.5 14c2.5 0 3.8 2 3.8 5" />
        </svg>
      );
    case "file":
      return (
        <svg {...common}>
          <path d="M6 3h8.5L19 7.5V21H6z" />
          <path d="M14 3v5h5" />
          <path d="M9 13h7M9 17h7" />
        </svg>
      );
    case "plug":
      return (
        <svg {...common}>
          <path d="M9 3v5M15 3v5" />
          <path d="M6.5 8h11v3.5a5.5 5.5 0 01-11 0z" />
          <path d="M12 17v4" />
        </svg>
      );
    case "receipt":
      return (
        <svg {...common}>
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
          <path d="M9 8h6M9 12h6" />
        </svg>
      );
  }
}

function Chevron({ direction }: { direction: "left" | "right" | "down" }) {
  const d =
    direction === "left"
      ? "M15 6l-6 6 6 6"
      : direction === "right"
        ? "M9 6l6 6-6 6"
        : "M6 9l6 6 6-6";
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="shrink-0"
    >
      <path d={d} />
    </svg>
  );
}

export default function ConfigSidebar() {
  const pathname = usePathname();
  const active = activeConfigItem(pathname);

  // Escritorio: fijo abierto (por defecto) o contraído; el cursor/teclado lo despliega encima.
  const [pinned, setPinned] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // Tras contraerlo con el botón el cursor sigue encima: no se vuelve a abrir hasta que salga.
  const [suppressHover, setSuppressHover] = useState(false);
  // Celular: lista abierta.
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "0") setPinned(false);
    } catch {
      // sin almacenamiento (ventana privada, datos bloqueados): queda abierto
    }
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  function togglePinned() {
    const next = !pinned;
    setPinned(next);
    if (!next) setSuppressHover(true);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // solo es una comodidad
    }
  }

  const expanded = pinned || focused || (hovered && !suppressHover);
  const floating = expanded && !pinned;

  function rowClass(item: ConfigItem, mobile: boolean) {
    const isActive = active?.href === item.href;
    return (
      "relative flex items-center gap-3 rounded-lg text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 " +
      (mobile ? "min-h-11 px-3 py-2 " : "min-h-10 px-[11px] py-2 ") +
      (isActive
        ? "bg-brand-50 font-semibold text-brand-700"
        : "text-neutral-700 hover:bg-neutral-100 hover:text-navy-900")
    );
  }

  return (
    <>
      {/* Celular */}
      <div className="mb-6 md:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          aria-controls="config-menu-mobile"
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-2 text-left shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <span className="min-w-0">
            <span className="block text-xs font-semibold uppercase tracking-wide text-neutral-400">
              Configuración
            </span>
            <span className="block truncate text-sm font-semibold text-navy-900">
              {active?.label ?? "Elegí una opción"}
            </span>
          </span>
          <span
            className={
              "text-neutral-500 transition-transform " + (mobileOpen ? "rotate-180" : "")
            }
          >
            <Chevron direction="down" />
          </span>
        </button>
        {mobileOpen && (
          <nav
            id="config-menu-mobile"
            aria-label="Configuración"
            className="mt-2 rounded-xl border border-neutral-200 bg-white p-2 shadow-sm"
          >
            {CONFIG_GROUPS.map((group) => (
              <div key={group.title} className="mb-1 last:mb-0">
                <h2 className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  {group.title}
                </h2>
                {group.items.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active?.href === item.href ? "page" : undefined}
                    className={rowClass(item, true)}
                  >
                    <Icon name={item.icon} />
                    <span className="min-w-0">
                      <span className="block">{item.label}</span>
                      <span className="block text-xs font-normal text-neutral-500">
                        {item.desc}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            ))}
          </nav>
        )}
      </div>

      {/* Computadora y tablet */}
      <aside
        className="sticky top-6 hidden shrink-0 self-start transition-[width] duration-200 md:block"
        style={{ width: pinned ? WIDTH_OPEN : WIDTH_RAIL }}
      >
        <nav
          aria-label="Configuración"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => {
            setHovered(false);
            setSuppressHover(false);
          }}
          onFocus={(e) => {
            if (e.target.matches(":focus-visible")) setFocused(true);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
          }}
          className={
            "relative z-20 overflow-hidden rounded-2xl border border-neutral-200 bg-white p-1.5 transition-[width,box-shadow] duration-200 " +
            (floating ? "shadow-xl" : "shadow-sm")
          }
          style={{ width: expanded ? WIDTH_OPEN : WIDTH_RAIL }}
        >
          <div
            className={
              "mb-1 flex min-h-10 items-center " + (expanded ? "justify-between pl-2.5" : "justify-center")
            }
          >
            {expanded && (
              <span className="whitespace-nowrap text-sm font-bold text-navy-900">
                Configuración
              </span>
            )}
            <button
              type="button"
              onClick={togglePinned}
              aria-label={pinned ? "Contraer el menú" : "Mantener el menú abierto"}
              aria-pressed={pinned}
              title={pinned ? "Contraer el menú" : "Mantener el menú abierto"}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 transition hover:bg-neutral-100 hover:text-navy-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <Chevron direction={pinned ? "left" : "right"} />
            </button>
          </div>

          {CONFIG_GROUPS.map((group) => (
            <div key={group.title}>
              {expanded ? (
                <h2 className="whitespace-nowrap px-[11px] pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  {group.title}
                </h2>
              ) : (
                <div className="mx-2 my-2 border-t border-neutral-200" aria-hidden />
              )}
              {group.items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  title={`${item.label} — ${item.desc}`}
                  aria-label={expanded ? undefined : item.label}
                  aria-current={active?.href === item.href ? "page" : undefined}
                  className={rowClass(item, false)}
                >
                  {active?.href === item.href && (
                    <span
                      aria-hidden
                      className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand-600"
                    />
                  )}
                  <Icon name={item.icon} />
                  {expanded && <span className="whitespace-nowrap">{item.label}</span>}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
}
