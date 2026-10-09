import Link from "next/link";
import AdminNav from "@/components/AdminNav";
import LogoutButton from "@/components/LogoutButton";
import BlendLogo from "@/components/BlendLogo";
import HeaderInbox from "@/components/HeaderInbox";

// Header compartido por el panel (/admin/*) y la comanda. La marca "Blend" y
// los accesos Dashboard / Configuración / Cerrar sesión se ven IGUAL en las dos
// pantallas. `subtitle` (ej. "Comanda · N pedidos activos") y `extras`
// (campanita, botón de refrescar, hora de sincronización) son solo de la comanda.
// Nota: "Blend" es la marca del producto/panel — no confundir con el nombre
// del local (tenant) que se ve en el storefront del cliente, ej. "Rowlys".
// Paleta Blend: el wordmark usa navy (color estructural/texto de marca); el
// rojo (`brand-*`) queda reservado para botones, nav activo y links.
// `wide` lo usa la comanda: su contenido es max-w-7xl y lleva más controles, así
// que el header toma el mismo ancho (si no, se parte en dos renglones y el logo
// queda desalineado con el resto de la pantalla).
export default function AdminHeader({
  subtitle,
  extras,
  wide,
}: {
  subtitle?: React.ReactNode;
  extras?: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <header className="border-b border-neutral-200 bg-white">
      <div
        className={
          "mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-4 " +
          (wide ? "max-w-7xl" : "max-w-5xl")
        }
      >
        <div className="flex items-baseline gap-2 whitespace-nowrap">
          <Link
            href="/admin"
            aria-label="Blend — ir al panel"
          >
            <BlendLogo className="text-2xl" />
          </Link>
          {subtitle}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2 whitespace-nowrap text-sm">
          {extras}
          <HeaderInbox />
          <div className="flex items-center gap-1">
            <AdminNav />
            <LogoutButton />
          </div>
        </div>
      </div>
    </header>
  );
}
