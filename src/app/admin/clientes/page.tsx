import { headers } from "next/headers";
import { parseRole } from "@/lib/permissions";
import { ROLE_HEADER } from "@/lib/tenant";
import ClientesClient from "./clientes-client";
import ClientesAtencionClient from "./clientes-atencion-client";

export const dynamic = "force-dynamic";

// El gerente ve la pantalla completa de clientes (compras, gasto, historial). La cocina ve una
// versión de atención: buscar y contactar, sin ninguna cifra comercial. El rol lo escribe
// middleware.ts; si no es gerente se muestra la versión acotada.
export default function ClientesPage() {
  const role = parseRole(headers().get(ROLE_HEADER));
  return role === "MANAGER" ? <ClientesClient /> : <ClientesAtencionClient />;
}
