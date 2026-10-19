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
let cached: Promise<Me | null> | null = null;

function fetchMe(): Promise<Me | null> {
  if (!cached) {
    cached = apiFetch<Me>("/api/admin/me").catch(() => {
      cached = null; // que un fallo no quede guardado para siempre
      return null;
    });
  }
  return cached;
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
