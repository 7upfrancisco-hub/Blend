import ConfigSidebar from "@/components/ConfigSidebar";

// Las pantallas de Configuración comparten este menú lateral. La carpeta (config) solo las
// agrupa: las direcciones son las de siempre (/admin/zonas-envio, /admin/configuracion/usuarios…).
// Los permisos no pasan por acá: el middleware ya le cierra estas direcciones a la cocina.
export default function ConfigLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="md:flex md:items-start md:gap-8">
      <ConfigSidebar />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
