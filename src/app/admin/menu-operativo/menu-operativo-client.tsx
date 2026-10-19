"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";

// Menú operativo: marcar productos y adicionales como disponibles o agotados durante el turno.
// Sin precios ni costos. El cambio rige en la carta y en la toma de pedidos al instante; los
// pedidos que ya están aceptados no se tocan.

type Item = { id: string; name: string; available: boolean; outOfStock: boolean };
type Data = {
  categories: { id: string; name: string; products: Item[] }[];
  groups: { id: string; name: string; options: Item[] }[];
};

const REFRESH_MS = 30_000;

export default function MenuOperativoClient() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const load = useCallback(() => {
    apiFetch<Data>("/api/admin/menu-availability")
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err: ApiError) => setError(err.message));
  }, []);

  // Se refresca solo: otra persona del local puede haber marcado algo.
  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  async function set(type: "product" | "option", item: Item, available: boolean) {
    setBusy(item.id);
    setError(null);
    try {
      await apiFetch("/api/admin/menu-availability", {
        method: "PATCH",
        body: JSON.stringify({ type, id: item.id, available }),
      });
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
      load();
    }
  }

  const term = q.trim().toLowerCase();
  const match = (name: string) => !term || name.toLowerCase().includes(term);

  const categories = useMemo(
    () =>
      (data?.categories ?? [])
        .map((c) => ({ ...c, products: c.products.filter((p) => match(p.name)) }))
        .filter((c) => c.products.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, term]
  );
  const groups = useMemo(
    () =>
      (data?.groups ?? [])
        .map((g) => ({ ...g, options: g.options.filter((o) => match(o.name) || match(g.name)) }))
        .filter((g) => g.options.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, term]
  );

  return (
    <div>
      <h2 className="mb-2 text-2xl font-bold text-navy-900">Menú operativo</h2>
      <p className="mb-5 max-w-2xl text-sm text-neutral-500">
        Marcá lo que se terminó y volvé a habilitarlo cuando haya de nuevo. El cambio se ve enseguida en la carta y al
        tomar pedidos; los pedidos ya aceptados no se modifican. Los precios y el resto del menú los maneja el gerente.
      </p>

      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Buscar un producto o adicional"
        className="mb-5 w-full max-w-md rounded-lg border border-neutral-300 px-4 py-2 text-sm focus:border-brand-500 focus:outline-none"
      />

      {error && <p className="mb-4 max-w-2xl rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {data === null ? (
        <p className="text-neutral-500">Cargando...</p>
      ) : categories.length === 0 && groups.length === 0 ? (
        <p className="text-neutral-500">{term ? "No hay nada que coincida." : "Todavía no hay productos cargados."}</p>
      ) : (
        <div className="max-w-2xl space-y-6">
          {categories.map((c) => (
            <section key={c.id}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">{c.name}</h3>
              <ul className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white shadow-sm">
                {c.products.map((p) => (
                  <Row key={p.id} item={p} busy={busy === p.id} onSet={(v) => set("product", p, v)} />
                ))}
              </ul>
            </section>
          ))}

          {groups.length > 0 && <h3 className="pt-2 text-lg font-bold text-navy-900">Adicionales</h3>}
          {groups.map((g) => (
            <section key={g.id}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">{g.name}</h3>
              <ul className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white shadow-sm">
                {g.options.map((o) => (
                  <Row key={o.id} item={o} busy={busy === o.id} onSet={(v) => set("option", o, v)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ item, busy, onSet }: { item: Item; busy: boolean; onSet: (available: boolean) => void }) {
  return (
    <li className={"flex items-center justify-between gap-4 px-5 py-3 " + (item.available ? "" : "bg-neutral-50")}>
      <div className="min-w-0">
        <p className={"truncate font-medium " + (item.available ? "text-neutral-900" : "text-neutral-400")}>
          {item.name}
        </p>
        {item.outOfStock && item.available && (
          <p className="text-xs text-amber-600">Se está quedando sin insumos (lo controla el stock)</p>
        )}
      </div>
      <div
        role="group"
        aria-label={`Estado de ${item.name}`}
        className="flex shrink-0 overflow-hidden rounded-lg border border-neutral-300 text-sm font-medium"
      >
        <button
          type="button"
          disabled={busy}
          aria-pressed={item.available}
          onClick={() => !item.available && onSet(true)}
          className={
            "px-3 py-1.5 transition disabled:opacity-60 " +
            (item.available ? "bg-green-600 text-white" : "bg-white text-neutral-600 hover:bg-neutral-100")
          }
        >
          Disponible
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={!item.available}
          onClick={() => item.available && onSet(false)}
          className={
            "px-3 py-1.5 transition disabled:opacity-60 " +
            (!item.available ? "bg-red-600 text-white" : "bg-white text-neutral-600 hover:bg-neutral-100")
          }
        >
          Agotado
        </button>
      </div>
    </li>
  );
}
