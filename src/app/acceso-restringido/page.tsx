import type { Metadata } from "next";
import Link from "next/link";
import BlendLogo from "@/components/BlendLogo";
import LogoutButton from "@/components/LogoutButton";

export const metadata: Metadata = {
  title: "Blend | Acceso restringido",
};

// A donde middleware.ts manda a un usuario que intenta abrir una pantalla que su rol no
// tiene permitida (por ejemplo, la cocina escribiendo /admin en la barra). No lleva datos
// del local ni requiere sesión: solo avisa y ofrece volver a la comanda.
export default function AccesoRestringidoPage() {
  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-blend-mist to-white font-blend">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-5">
        <BlendLogo className="text-2xl" />
        <LogoutButton className="text-sm font-medium text-slate-500 hover:text-blend-navy hover:underline" />
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-6 pb-20">
        <p className="text-sm font-semibold uppercase tracking-wide text-blend-red">
          Acceso restringido
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-blend-navy">
          Tu usuario no tiene acceso a esta sección
        </h1>
        <p className="mt-3 max-w-xl text-slate-600">
          Si necesitás entrar acá, pedíselo al gerente del local.
        </p>
        <div className="mt-8">
          <Link
            href="/comanda"
            className="inline-block rounded-xl bg-blend-red px-5 py-3 font-semibold text-white transition hover:bg-blend-red-dark"
          >
            Volver a comanda
          </Link>
        </div>
      </main>
    </div>
  );
}
