"use client";

import { useState } from "react";

// Botón de confirmación de la baja. Llama directo a fetch (no a apiFetch): esta pantalla es pública
// y no tiene sesión que renovar.
export default function UnsubscribeButton({ token, storeName }: { token: string; storeName: string }) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit() {
    setState("sending");
    try {
      const res = await fetch(`/api/baja/${token}`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setMessage(data?.error ?? "No pudimos darte de baja. Probá de nuevo en un rato.");
        setState("error");
        return;
      }
      setState("done");
    } catch {
      setMessage("No pudimos conectarnos. Probá de nuevo en un rato.");
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <p className="mt-6 rounded-xl bg-emerald-50 px-4 py-3 text-emerald-800" role="status">
        Listo. Ya no vas a recibir promociones de {storeName}.
      </p>
    );
  }

  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={submit}
        disabled={state === "sending"}
        className="rounded-xl bg-blend-red px-5 py-3 font-semibold text-white transition hover:bg-blend-red-dark disabled:opacity-60"
      >
        {state === "sending" ? "Dándote de baja..." : "Sí, darme de baja"}
      </button>
      {state === "error" && <p className="mt-3 text-sm text-red-700">{message}</p>}
    </div>
  );
}
