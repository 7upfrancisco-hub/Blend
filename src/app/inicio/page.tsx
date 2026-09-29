import Link from "next/link";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { TENANT_HEADER } from "@/lib/tenant";
import BlendLogo from "@/components/BlendLogo";
import LogoutButton from "@/components/LogoutButton";

export const dynamic = "force-dynamic";

// Después del login de un local: elegir a dónde entrar. La PC de la cocina
// suele ir directo a la comanda; el dueño, al panel. Protegida por
// middleware.ts (sesión de tenant), igual que /admin y /comanda.
export default async function InicioPage() {
  const tenantId = headers().get(TENANT_HEADER);
  const settings = tenantId
    ? await prisma.settings.findUnique({
        where: { tenantId },
        select: { storeName: true },
      })
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-blend-mist to-white font-blend">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-5">
        <BlendLogo className="text-2xl" />
        <LogoutButton className="text-sm font-medium text-slate-500 hover:text-blend-navy hover:underline" />
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 pb-20">
        <p className="text-sm font-semibold uppercase tracking-wide text-blend-red">
          Hola{settings?.storeName ? `, ${settings.storeName}` : ""}
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-blend-navy">
          ¿A dónde querés entrar?
        </h1>

        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          <Link
            href="/comanda"
            className="group rounded-2xl border-2 border-transparent bg-white p-7 shadow-lg shadow-blend-navy/5 transition hover:border-blend-red"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blend-red text-xl font-extrabold text-white">
              C
            </span>
            <h2 className="mt-5 text-xl font-bold text-blend-navy">Comanda</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Pedidos en vivo para la cocina: aceptar, preparar, despachar e imprimir.
            </p>
            <p className="mt-5 text-sm font-semibold text-blend-red group-hover:underline">
              Abrir comanda →
            </p>
          </Link>

          <Link
            href="/admin"
            className="group rounded-2xl border-2 border-transparent bg-white p-7 shadow-lg shadow-blend-navy/5 transition hover:border-blend-navy"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blend-navy text-xl font-extrabold text-white">
              P
            </span>
            <h2 className="mt-5 text-xl font-bold text-blend-navy">Panel de administración</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Tu carta, métricas, clientes, promociones, configuración y facturas.
            </p>
            <p className="mt-5 text-sm font-semibold text-blend-navy group-hover:underline">
              Abrir panel →
            </p>
          </Link>
        </div>
      </main>
    </div>
  );
}
