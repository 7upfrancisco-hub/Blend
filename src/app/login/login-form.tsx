"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import BlendLogo from "@/components/BlendLogo";
import { resetMe } from "@/lib/use-me";

// Login de cada local (tenant) con la marca Blend. Sin `?next=`, termina en
// /inicio, donde el local elige entre la comanda y el panel.
export default function LoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(
    searchParams.get("disabled") === "user"
      ? "Tu usuario fue desactivado. Hablá con el gerente del local."
      : searchParams.get("disabled")
        ? "Este local está desactivado. Contactá a Blend."
        : searchParams.get("expired")
          ? "Tu sesión venció. Volvé a entrar para seguir."
          : null
  );
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "No se pudo iniciar sesión.");
        return;
      }
      resetMe(); // que el encabezado no muestre al usuario anterior
      router.push(searchParams.get("next") || "/inicio");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-blend-mist to-white font-blend">
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 px-6 py-12">
        <div className="text-center">
          <Link href="/" aria-label="Blend — inicio">
            <BlendLogo className="text-5xl" />
          </Link>
          <p className="mt-3 text-slate-500">Ingresá a tu local</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-lg shadow-blend-navy/5"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="username" className="text-sm font-semibold text-blend-navy">
              Usuario
            </label>
            <input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="rounded-xl border border-slate-300 px-4 py-3 focus:border-blend-navy focus:outline-none focus:ring-2 focus:ring-blend-navy/10"
              autoComplete="username"
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="password" className="text-sm font-semibold text-blend-navy">
              Contraseña
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-xl border border-slate-300 px-4 py-3 focus:border-blend-navy focus:outline-none focus:ring-2 focus:ring-blend-navy/10"
              autoComplete="current-password"
            />
          </div>
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-blend-red">{error}</p>
          )}
          <button
            type="submit"
            disabled={loading || !username || !password}
            className="mt-1 rounded-xl bg-blend-red px-4 py-3 font-semibold text-white transition hover:bg-blend-red-dark disabled:opacity-60"
          >
            {loading ? "Ingresando..." : "Ingresar"}
          </button>
        </form>

        <p className="text-center text-sm text-slate-500">
          ¿Todavía no usás Blend?{" "}
          <Link href="/#planes" className="font-semibold text-blend-navy hover:underline">
            Conocé los planes
          </Link>
        </p>
      </main>
    </div>
  );
}
