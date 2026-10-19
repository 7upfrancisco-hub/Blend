import { headers } from "next/headers";
import { parseRole } from "@/lib/permissions";
import { ROLE_HEADER } from "@/lib/tenant";
import DashboardClient from "./dashboard-client";
import KitchenDashboardClient from "./kitchen-dashboard-client";

export const dynamic = "force-dynamic";

// El gerente ve el panel completo; la cocina ve su propio dashboard, que habla de productos
// (qué se vende más, qué está pausado) y no trae ningún número del negocio. El rol lo escribe
// middleware.ts; si no es gerente se muestra la versión de cocina, la más acotada.
export default function AdminPage() {
  const role = parseRole(headers().get(ROLE_HEADER));
  return role === "MANAGER" ? <DashboardClient /> : <KitchenDashboardClient />;
}
