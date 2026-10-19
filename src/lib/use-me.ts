"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import type { UserRole } from "@/lib/permissions";

export interface Me {
  username: string;
  name: string;
  role: UserRole;
}

// Quién está usando el panel. Se pide una sola vez por carga de página y se comparte entre
// todos los componentes que lo usan (encabezado, comanda, etc.). Mientras no llega, es null:
// quien lo use debe mostrar lo mínimo (sin datos de gerente) hasta saber el rol.
// Se invalida al iniciar y al cerrar sesión (resetMe): la navegación entre pantallas no recarga la
// página, y sin esto quien entra con otro usuario seguiría viendo el nombre y el rol del anterior.
// Además vence cada 5 minutos, para que un cambio de rol se note sin tener que recargar.
const ME_TTL_MS = 5 * 60 * 1000;
let cached: { promise: Promise<Me | null>; at: number } | null = null;

export function resetMe() {
  cached = null;
}

function fetchMe(): Promise<Me | null> {
  if (!cached || Date.now() - cached.at > ME_TTL_MS) {
    const entry = {
      at: Date.now(),
      promise: apiFetch<Me>("/api/admin/me").catch(() => {
        if (cached === entry) cached = null; // que un fallo no quede guardado
        return null;
      }),
    };
    cached = entry;
  }
  return cached.promise;
}

export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let alive = true;
    fetchMe().then((m) => alive && setMe(m));
    return () => {
      alive = false;
    };
  }, []);
  return me;
}
