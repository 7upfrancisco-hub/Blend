"use client";

import { useRouter } from "next/navigation";
import { resetMe } from "@/lib/use-me";

// `endpoint`/`redirectTo` por defecto son los del login de tenant
// (/login). El super-admin de Blend (Fase 26c) reusa este mismo botón
// pasando los suyos (/api/blend-admin/logout, /blend-admin/login) — son dos
// sistemas de sesión completamente aparte (ver src/lib/auth.ts).
export default function LogoutButton({
  endpoint = "/api/auth/logout",
  redirectTo = "/login",
  className = "text-sm font-medium text-neutral-500 hover:text-brand-600 hover:underline",
}: {
  endpoint?: string;
  redirectTo?: string;
  className?: string;
}) {
  const router = useRouter();

  async function handleLogout() {
    await fetch(endpoint, { method: "POST" });
    resetMe();
    router.push(redirectTo);
    router.refresh();
  }

  return (
    <button onClick={handleLogout} className={className}>
      Cerrar sesión
    </button>
  );
}
