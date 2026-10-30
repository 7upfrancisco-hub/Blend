"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import {
  CLUB_CHARACTER_DIM,
  CLUB_GALLERY_DIM,
  CLUB_LIMITS,
  CLUB_SECTION_LABELS,
  clubToday,
  isClubNewsLive,
  type ClubCharacterCard,
  type ClubContent,
  type ClubNews,
  type ClubSectionKey,
} from "@/lib/club-shared";
import type { ClubStatsDTO } from "@/lib/club-events";
import { Field, ImageField, ListHeader, MultiUpload, addBtn, inputCls, labelCls, move, smallBtn } from "./club-ui";

// Las tarjetas más grandes del panel del Club: Favoritos (elegir productos de la carta), Mundo del local (personajes,
// novedades y fotos) y el uso del Club. Ver club-client.tsx.

const L = CLUB_LIMITS;

// --- Favoritos -------------------------------------------------------------------------------------------------

interface CatalogProduct {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  available: boolean;
  category: string;
}

export function FavoritesEditor({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [catalog, setCatalog] = useState<CatalogProduct[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    apiFetch<CatalogProduct[]>("/api/admin/club/products")
      .then(setCatalog)
      .catch(() => setFailed(true));
  }, []);

  const byId = useMemo(() => new Map((catalog ?? []).map((p) => [p.id, p])), [catalog]);
  const q = query.trim().toLowerCase();
  const options = (catalog ?? []).filter((p) => !ids.includes(p.id) && (!q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))).slice(0, 30);

  if (failed) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">No se pudo cargar tu catálogo. Recargá la página.</p>;
  if (!catalog) return <p className="text-sm text-neutral-500">Cargando tu catálogo…</p>;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className={labelCls}>
          Elegidos ({ids.length}/{L.favorites})
        </p>
        {ids.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">Todavía no elegiste ninguno. Agregalos de la lista de abajo.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {ids.map((id, i) => {
              const p = byId.get(id);
              return (
                <li key={id} className="flex items-center gap-3 rounded-xl border border-neutral-200 p-2">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-neutral-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p?.imageUrl && <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-navy-900">{p?.name ?? "Producto que ya no existe"}</p>
                    <p className="truncate text-xs text-neutral-500">
                      {p ? `${p.category} · ${formatCurrency(p.price)}` : "Se saca solo de los favoritos al guardar"}
                    </p>
                    {p && !p.available && <p className="text-xs font-medium text-amber-700">Desactivado en tu carta: hoy no se muestra</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" onClick={() => onChange(move(ids, i, -1))} disabled={i === 0} aria-label={`Subir ${p?.name ?? "producto"}`} className={smallBtn}>
                      ↑
                    </button>
                    <button type="button" onClick={() => onChange(move(ids, i, 1))} disabled={i === ids.length - 1} aria-label={`Bajar ${p?.name ?? "producto"}`} className={smallBtn}>
                      ↓
                    </button>
                    <button type="button" onClick={() => onChange(ids.filter((x) => x !== id))} className="ml-1 text-xs font-medium text-red-600 hover:underline">
                      Quitar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {ids.length < L.favorites && (
        <div>
          <label className={labelCls} htmlFor="club-fav-search">
            Agregar un producto
          </label>
          <input id="club-fav-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre o categoría" className={inputCls} />
          <ul className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-neutral-200">
            {options.length === 0 ? (
              <li className="px-3 py-3 text-sm text-neutral-500">{catalog.length === 0 ? "Todavía no cargaste productos." : "No hay productos que coincidan."}</li>
            ) : (
              options.map((p) => (
                <li key={p.id} className="border-b border-neutral-100 last:border-b-0">
                  <button type="button" onClick={() => onChange([...ids, p.id])} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-neutral-50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-neutral-800">{p.name}</span>
                      <span className="block truncate text-xs text-neutral-500">
                        {p.category} · {formatCurrency(p.price)}
                        {!p.available ? " · desactivado" : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-brand-700">+ Agregar</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

// --- Mundo del local -------------------------------------------------------------------------------------------

type World = ClubContent["world"];

function newsState(n: ClubNews, today: string): { text: string; tone: string } {
  if (n.status === "draft") return { text: "Borrador: no se ve", tone: "text-neutral-500" };
  if (n.publishAt && n.publishAt > today) {
    const [y, m, d] = n.publishAt.split("-");
    return { text: `Programada para el ${d}/${m}/${y}: todavía no se ve`, tone: "text-amber-700" };
  }
  return { text: "Publicada: se ve en el Club", tone: "text-emerald-700" };
}

export function WorldEditor({ world, onChange, onError }: { world: World; onChange: (fn: (w: World) => World) => void; onError: (m: string | null) => void }) {
  const today = clubToday();
  const setChar = (i: number, ch: Partial<ClubCharacterCard>) => onChange((w) => ({ ...w, characters: w.characters.map((x, j) => (j === i ? { ...x, ...ch } : x)) }));
  const setNews = (i: number, ch: Partial<ClubNews>) => onChange((w) => ({ ...w, news: w.news.map((x, j) => (j === i ? { ...x, ...ch } : x)) }));

  return (
    <>
      <Field label="Título de la sección" value={world.title} max={L.headline} onChange={(v) => onChange((w) => ({ ...w, title: v }))} />
      <Field label="Texto de presentación (opcional)" value={world.text} max={L.chapterText} multiline rows={2} onChange={(v) => onChange((w) => ({ ...w, text: v }))} />

      <div className="border-t border-neutral-100 pt-4">
        <p className={labelCls}>Personajes</p>
        <p className="mb-3 mt-1 text-xs text-neutral-500">
          Imágenes originales de tu marca (PNG o WebP con fondo transparente, sin redibujar). Con una ficha se pueden tocar y la abren; sin ficha, solo se ven. Hasta {L.worldCharacters}.
        </p>
        <div className="flex flex-col gap-3">
          {world.characters.map((c, i) => (
            <div key={i} className="rounded-xl border border-neutral-200 p-4">
              <ListHeader index={i} count={world.characters.length} label="Personaje" onMove={(d) => onChange((w) => ({ ...w, characters: move(w.characters, i, d) }))} onRemove={() => onChange((w) => ({ ...w, characters: w.characters.filter((_, j) => j !== i) }))} />
              <div className="flex flex-col gap-3">
                <Field label="Nombre" value={c.name} max={L.characterName} onChange={(v) => setChar(i, { name: v })} />
                <Field label="Ficha (opcional)" value={c.text} max={L.characterText} multiline rows={3} placeholder="Quién es y qué lo hace especial." onChange={(v) => setChar(i, { text: v })} />
                <ImageField label="Imagen" value={c.imageUrl} dim={CLUB_CHARACTER_DIM} aspect="aspect-square" contain onChange={(u) => setChar(i, { imageUrl: u })} onError={onError} />
              </div>
            </div>
          ))}
        </div>
        {world.characters.length < L.worldCharacters && (
          <button type="button" onClick={() => onChange((w) => ({ ...w, characters: [...w.characters, { name: "", text: "", imageUrl: "" }] }))} className={addBtn + " mt-3"}>
            + Agregar personaje
          </button>
        )}
      </div>

      <div className="border-t border-neutral-100 pt-4">
        <p className={labelCls}>Novedades</p>
        <p className="mb-3 mt-1 text-xs text-neutral-500">
          Avisos del local. Una novedad se ve cuando está “Publicada” y su fecha ya llegó (sin fecha se ve enseguida); en borrador no se ve. Hasta {L.worldNews}.
        </p>
        <div className="flex flex-col gap-3">
          {world.news.map((n, i) => {
            const st = newsState(n, today);
            return (
              <div key={i} className="rounded-xl border border-neutral-200 p-4">
                <ListHeader index={i} count={world.news.length} label="Novedad" onMove={(d) => onChange((w) => ({ ...w, news: move(w.news, i, d) }))} onRemove={() => onChange((w) => ({ ...w, news: w.news.filter((_, j) => j !== i) }))} />
                <p className={"mb-3 text-xs font-medium " + st.tone}>{isClubNewsLive(n, today) ? "Publicada: se ve en el Club" : st.text}</p>
                <div className="flex flex-col gap-3">
                  <Field label="Título" value={n.title} max={L.newsTitle} onChange={(v) => setNews(i, { title: v })} />
                  <Field label="Texto" value={n.text} max={L.newsText} multiline rows={3} onChange={(v) => setNews(i, { text: v })} />
                  <ImageField label="Foto (opcional)" value={n.imageUrl} dim={CLUB_GALLERY_DIM} aspect="aspect-video" onChange={(u) => setNews(i, { imageUrl: u })} onError={onError} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Fecha de publicación (opcional)</label>
                      <input type="date" value={n.publishAt} onChange={(e) => setNews(i, { publishAt: e.target.value })} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Estado</label>
                      <select value={n.status} onChange={(e) => setNews(i, { status: e.target.value === "draft" ? "draft" : "published" })} className={inputCls}>
                        <option value="published">Publicada</option>
                        <option value="draft">Borrador</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Texto del botón (opcional)" value={n.buttonLabel} max={L.buttonLabel} placeholder="Ver más" onChange={(v) => setNews(i, { buttonLabel: v })} />
                    <Field label="Enlace del botón" value={n.linkUrl} max={L.link} placeholder="/mi-local/menu o https://…" onChange={(v) => setNews(i, { linkUrl: v })} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {world.news.length < L.worldNews && (
          <button type="button" onClick={() => onChange((w) => ({ ...w, news: [...w.news, { title: "", text: "", imageUrl: "", publishAt: "", status: "draft", buttonLabel: "", linkUrl: "" }] }))} className={addBtn + " mt-3"}>
            + Agregar novedad
          </button>
        )}
      </div>

      <div className="border-t border-neutral-100 pt-4">
        <p className={labelCls}>Fotos del local (opcional)</p>
        <p className="mb-3 mt-1 text-xs text-neutral-500">Una tira de fotos con epígrafe. El epígrafe también es la descripción para quien no ve la foto. Hasta {L.worldPhotos}.</p>
        <Field label="Título de las fotos" value={world.photosTitle} max={L.headline} placeholder="Así se vive" onChange={(v) => onChange((w) => ({ ...w, photosTitle: v }))} />
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {world.photos.map((m, i) => (
            <div key={i} className="rounded-xl border border-neutral-200 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={m.imageUrl} alt="" className="aspect-[4/5] w-full rounded-lg object-cover" />
              <input value={m.caption} maxLength={L.caption} placeholder="Epígrafe" aria-label="Epígrafe" onChange={(e) => onChange((w) => ({ ...w, photos: w.photos.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) }))} className="mt-2 w-full rounded-lg border border-neutral-300 px-2 py-1 text-xs focus:border-brand-600 focus:outline-none" />
              <div className="mt-1 flex items-center justify-between">
                <div className="flex gap-1">
                  <button type="button" onClick={() => onChange((w) => ({ ...w, photos: move(w.photos, i, -1) }))} disabled={i === 0} aria-label="Mover antes" className={smallBtn}>
                    ←
                  </button>
                  <button type="button" onClick={() => onChange((w) => ({ ...w, photos: move(w.photos, i, 1) }))} disabled={i === world.photos.length - 1} aria-label="Mover después" className={smallBtn}>
                    →
                  </button>
                </div>
                <button type="button" onClick={() => onChange((w) => ({ ...w, photos: w.photos.filter((_, j) => j !== i) }))} className="text-xs font-medium text-red-600 hover:underline">
                  Quitar
                </button>
              </div>
            </div>
          ))}
        </div>
        {world.photos.length < L.worldPhotos && (
          <div className="mt-3">
            <MultiUpload max={L.worldPhotos - world.photos.length} dim={CLUB_GALLERY_DIM} label="+ Agregar fotos" onUploaded={(urls) => onChange((w) => ({ ...w, photos: [...w.photos, ...urls.map((imageUrl) => ({ imageUrl, caption: "" }))].slice(0, L.worldPhotos) }))} onError={onError} />
          </div>
        )}
      </div>
    </>
  );
}

// --- Uso del Club ----------------------------------------------------------------------------------------------

const SECTION_NAMES: Record<string, string> = {
  ...CLUB_SECTION_LABELS,
  historia: "Historia",
  coins: "Mis coins",
  premios: "Mis premios",
  compras: "Mis compras",
};

export function StatsCard() {
  const [stats, setStats] = useState<ClubStatsDTO | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    apiFetch<ClubStatsDTO>("/api/admin/club/stats")
      .then(setStats)
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p className="text-sm text-neutral-500">No se pudo cargar el uso del Club.</p>;
  if (!stats) return <p className="text-sm text-neutral-500">Cargando…</p>;
  if (!stats.available) {
    return <p className="text-sm text-neutral-500">Todavía no se puede medir el uso: falta actualizar la base de datos. Cuando se actualice, vas a ver acá cuánto se usa tu Club.</p>;
  }
  const sections = Object.entries(stats.sections).sort((a, b) => b[1] - a[1]);
  const empty = sections.length === 0 && stats.topProducts.length === 0 && stats.rewardsVisits + stats.orderStarts + stats.rewardUses === 0;
  if (empty) return <p className="text-sm text-neutral-500">Todavía no hay visitas registradas en los últimos {stats.days} días. Los números empiezan a juntarse cuando tus clientes entran al Club.</p>;

  const tiles: [string, number][] = [
    ["Visitas a Mis premios", stats.rewardsVisits],
    ["Pedidos empezados desde el Club", stats.orderStarts],
    ["Premios elegidos para usar", stats.rewardUses],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map(([label, n]) => (
          <div key={label} className="rounded-xl border border-neutral-200 p-3">
            <p className="text-2xl font-extrabold text-navy-900">{n.toLocaleString("es-AR")}</p>
            <p className="text-xs text-neutral-500">{label}</p>
          </div>
        ))}
      </div>
      {sections.length > 0 && (
        <div>
          <p className={labelCls}>Secciones más vistas</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {sections.map(([key, n]) => (
              <li key={key} className="flex justify-between border-b border-neutral-100 py-1">
                <span>{SECTION_NAMES[key as ClubSectionKey] ?? key}</span>
                <span className="font-semibold">{n.toLocaleString("es-AR")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {stats.topProducts.length > 0 && (
        <div>
          <p className={labelCls}>Favoritos más tocados</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {stats.topProducts.map((p) => (
              <li key={p.id} className="flex justify-between border-b border-neutral-100 py-1">
                <span>{p.name}</span>
                <span className="font-semibold">{p.count.toLocaleString("es-AR")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
