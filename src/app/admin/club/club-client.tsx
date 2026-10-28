"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { downscaleImage, uploadImage } from "@/lib/image";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";
import {
  CLUB_GALLERY_DIM,
  CLUB_GALLERY_MAX,
  CLUB_STORY_MAX,
  CLUB_TITLE_MAX,
  type ClubSettingsDTO,
} from "@/lib/club-shared";

// Club (integración paga): la página de marca del local, /[slug]/club. Acá el local escribe su
// historia, arma la galería y prende o apaga el Club. Lo que el cliente ve de sus coins, premios
// y compras sale solo de Fidelización: no se carga nada a mano.

interface ClubAdminDTO extends ClubSettingsDTO {
  loyaltyActive: boolean;
  slug: string | null;
}

export default function ClubClient() {
  const [data, setData] = useState<ClubAdminDTO | null>(null);
  // false = el local no tiene la integración del Club activa (la API responde 409).
  const [available, setAvailable] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [title, setTitle] = useState("");
  const [story, setStory] = useState("");
  const [gallery, setGallery] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then(async (d) => {
        if (d.items.find((i) => i.key === "club")?.status !== "ACTIVE") {
          setAvailable(false);
          return;
        }
        const club = await apiFetch<ClubAdminDTO>("/api/admin/club");
        setData(club);
        setAvailable(true);
        setEnabled(club.enabled);
        setTitle(club.title);
        setStory(club.story);
        setGallery(club.gallery);
      })
      .catch((err: ApiError) => {
        setAvailable(false);
        setError(err.message);
      });
  }, []);

  function touch() {
    setSaved(false);
  }

  async function handlePhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      const room = CLUB_GALLERY_MAX - gallery.length;
      const urls: string[] = [];
      for (const file of files.slice(0, Math.max(0, room))) {
        const blob = await downscaleImage(file, CLUB_GALLERY_DIM);
        urls.push(await uploadImage(blob, file.name));
      }
      setGallery((prev) => [...prev, ...urls].slice(0, CLUB_GALLERY_MAX));
      touch();
      if (files.length > room) setError(`La galería admite hasta ${CLUB_GALLERY_MAX} fotos: se cargaron las que entraban.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function move(index: number, delta: -1 | 1) {
    setGallery((prev) => {
      const next = [...prev];
      const j = index + delta;
      if (j < 0 || j >= next.length) return prev;
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
    touch();
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const result = await apiFetch<ClubSettingsDTO>("/api/admin/club", {
        method: "PUT",
        body: JSON.stringify({ enabled, title, story, gallery }),
      });
      setData((d) => (d ? { ...d, ...result } : d));
      setEnabled(result.enabled);
      setTitle(result.title);
      setStory(result.story);
      setGallery(result.gallery);
      setSaved(true);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl">
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Club</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Una página propia de tu marca dentro de tu carta. Tus clientes entran desde su barra de coins:
        ven tu historia y tus fotos y, si se identifican, sus coins, sus premios y sus compras. La
        carta sigue abriendo directo.
      </p>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {available === null ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : available === false ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-neutral-700">
            Tu local no tiene activa la integración del Club. Podés pedirla desde Integraciones.
          </p>
          <Link
            href="/admin/integraciones"
            className="mt-4 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Ir a Integraciones
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {data && !data.loyaltyActive && (
            <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
              El Club necesita la integración de Fidelización activa. Mientras no lo esté, tus clientes
              no ven el Club.
            </p>
          )}

          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-bold text-navy-900">Mostrar el Club en mi carta</h3>
                <p className="mt-1 text-xs text-neutral-500">
                  Prendido, la barra de coins de tu carta lleva al Club. Apagado, abre el “Mis
                  beneficios” de siempre. Conviene prenderlo cuando ya cargaste tu historia.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label="Mostrar el Club en la carta"
                onClick={() => {
                  setEnabled((v) => !v);
                  touch();
                }}
                className={
                  "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition " +
                  (enabled ? "bg-brand-600" : "bg-neutral-300")
                }
              >
                <span
                  className={
                    "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " +
                    (enabled ? "left-[22px]" : "left-0.5")
                  }
                />
              </button>
            </div>
            {data?.slug && (
              <p className="mt-3 text-xs text-neutral-500">
                Dirección del Club:{" "}
                <Link
                  href={`/${data.slug}/club`}
                  target="_blank"
                  className="font-medium text-brand-700 hover:underline"
                >
                  /{data.slug}/club
                </Link>
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <h3 className="font-bold text-navy-900">Nuestra historia</h3>
            <p className="mt-1 text-xs text-neutral-500">
              Lo que ve cualquiera que abre el Club, sin identificarse. Usa los colores, la portada y
              la tipografía de Personalización.
            </p>
            <label className="mt-4 block text-sm font-medium text-neutral-700">Título</label>
            <input
              value={title}
              maxLength={CLUB_TITLE_MAX}
              onChange={(e) => {
                setTitle(e.target.value);
                touch();
              }}
              placeholder="Ej.: Club Smash"
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none"
            />
            <label className="mt-4 block text-sm font-medium text-neutral-700">Historia</label>
            <textarea
              value={story}
              maxLength={CLUB_STORY_MAX}
              onChange={(e) => {
                setStory(e.target.value);
                touch();
              }}
              rows={7}
              placeholder="Contá cómo nació tu local, quiénes son, qué los hace distintos…"
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none"
            />
            <p className="mt-1 text-right text-xs text-neutral-400">
              {story.length}/{CLUB_STORY_MAX}
            </p>
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <h3 className="font-bold text-navy-900">Galería</h3>
            <p className="mt-1 text-xs text-neutral-500">
              Fotos del local, del equipo y de tus productos. Hasta {CLUB_GALLERY_MAX}; se achican solas
              al subirlas. La primera es la más grande.
            </p>

            {gallery.length > 0 && (
              <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {gallery.map((url, i) => (
                  <li key={`${i}-${url}`} className="overflow-hidden rounded-lg border border-neutral-200">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" className="aspect-square w-full object-cover" />
                    <div className="flex items-center justify-between gap-1 p-1.5">
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => move(i, -1)}
                          disabled={i === 0}
                          aria-label="Mover antes"
                          className="rounded border border-neutral-300 px-2 py-0.5 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-30"
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          onClick={() => move(i, 1)}
                          disabled={i === gallery.length - 1}
                          aria-label="Mover después"
                          className="rounded border border-neutral-300 px-2 py-0.5 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-30"
                        >
                          →
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setGallery((prev) => prev.filter((_, j) => j !== i));
                          touch();
                        }}
                        className="text-xs font-medium text-red-600 hover:underline"
                      >
                        Quitar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {gallery.length < CLUB_GALLERY_MAX && (
              <label
                className={
                  "mt-4 inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " +
                  (uploading ? "pointer-events-none opacity-60" : "")
                }
              >
                <input type="file" accept="image/*" multiple onChange={handlePhotos} className="hidden" />
                {uploading ? "Subiendo..." : "+ Agregar fotos"}
              </label>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={save}
              disabled={saving || uploading}
              className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
            >
              {saving ? "Guardando..." : "Guardar"}
            </button>
            {saved && <span className="text-sm text-emerald-700">Guardado.</span>}
          </div>
        </div>
      )}
    </div>
  );
}
