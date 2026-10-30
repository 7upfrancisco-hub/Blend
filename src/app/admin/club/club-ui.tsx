"use client";

import { useState } from "react";
import { upload } from "@vercel/blob/client";
import { apiFetch } from "@/lib/api-client";
import { downscaleImage, uploadImage } from "@/lib/image";
import { isValidHex } from "@/lib/theme-color";
import { CLUB_VIDEO, CLUB_TONES, CLUB_TONE_LABELS, clubParagraphs, type ClubTone } from "@/lib/club-shared";

// Piezas de formulario que comparten las tarjetas del panel del Club (campos, interruptores, fotos, videos y listas
// ordenables). Ver club-client.tsx.

export const inputCls = "mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none";
export const labelCls = "block text-sm font-medium text-neutral-700";
export const cardCls = "rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm";
export const smallBtn = "rounded border border-neutral-300 px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-30";
export const addBtn = "w-fit rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50";

export function splitAbout(text: string): [string, string] {
  const ps = clubParagraphs(text);
  return [ps[0] ?? "", ps[1] ?? ""];
}

export function move<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const j = index + delta;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}

export function Card({ title, hint, children, aside }: { title: string; hint?: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className={cardCls}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-bold text-navy-900">{title}</h3>
          {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
        </div>
        {aside}
      </div>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={"relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition " + (checked ? "bg-brand-600" : "bg-neutral-300")}
    >
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " + (checked ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

export function Field({ label, value, onChange, max, multiline = false, placeholder, rows = 4 }: { label: string; value: string; onChange: (v: string) => void; max: number; multiline?: boolean; placeholder?: string; rows?: number }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {multiline ? (
        <textarea value={value} maxLength={max} rows={rows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />
      ) : (
        <input value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />
      )}
      {multiline && <p className="mt-1 text-right text-xs text-neutral-400">{value.length}/{max}</p>}
    </div>
  );
}

export function ToneSelect({ value, onChange }: { value: ClubTone; onChange: (v: ClubTone) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-neutral-500">
      Fondo
      <select value={value} onChange={(e) => onChange(e.target.value as ClubTone)} className="rounded-lg border border-neutral-300 px-2 py-1 text-sm text-neutral-700">
        {CLUB_TONES.map((t) => (
          <option key={t} value={t}>
            {CLUB_TONE_LABELS[t]}
          </option>
        ))}
      </select>
    </label>
  );
}

// Imagen con vista previa: sube (achicada) y devuelve la dirección. `contain` para recursos con transparencia.
export function ImageField({ label, value, onChange, dim, aspect = "aspect-[4/3]", contain = false, onError }: { label?: string; value: string; onChange: (url: string) => void; dim: number; aspect?: string; contain?: boolean; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    onError(null);
    setBusy(true);
    try {
      onChange(await uploadImage(await downscaleImage(file, dim), file.name));
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {label && <label className={labelCls}>{label}</label>}
      <div className="mt-1 flex items-center gap-3">
        <div className={"w-28 shrink-0 overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100 " + aspect}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {value ? <img src={value} alt="" className={"h-full w-full " + (contain ? "object-contain" : "object-cover")} /> : <span className="flex h-full items-center justify-center text-[11px] text-neutral-400">Sin foto</span>}
        </div>
        <div className="flex flex-col items-start gap-1">
          <label className={"cursor-pointer rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " + (busy ? "pointer-events-none opacity-60" : "")}>
            <input type="file" accept="image/*" onChange={pick} className="hidden" />
            {busy ? "Subiendo..." : value ? "Cambiar" : "Subir foto"}
          </label>
          {value && (
            <button type="button" onClick={() => onChange("")} className="text-xs font-medium text-red-600 hover:underline">
              Quitar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Duración de un video (en segundos), leída del propio archivo antes de subirlo.
export function readVideoSeconds(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(v.duration);
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo leer el video. Probá con un .mp4 (H.264) o un .webm."));
    };
    v.src = url;
  });
}

// Video de fondo (opcional): se valida (formato, peso y duración), se sube y queda con vista previa. La imagen del
// local queda siempre de respaldo para quien no puede o no debe reproducirlo.
export function VideoField({ label, value, onChange, onError }: { label: string; value: string; onChange: (url: string) => void; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    onError(null);
    if (!CLUB_VIDEO.types.includes(file.type)) {
      onError("El video tiene que ser .mp4 o .webm.");
      return;
    }
    if (file.size > CLUB_VIDEO.maxBytes) {
      onError(`El video pesa ${mb(file.size)} MB y el máximo es ${mb(CLUB_VIDEO.maxBytes)} MB. Exportalo más liviano (720p y sin sonido).`);
      return;
    }
    setBusy(true);
    try {
      const seconds = await readVideoSeconds(file);
      // Algunos archivos no informan su duración (queda infinita): ahí solo vale el tope de peso.
      if (Number.isFinite(seconds) && seconds > CLUB_VIDEO.maxSeconds) {
        throw new Error(`El video dura ${Math.round(seconds)} segundos y el máximo es ${CLUB_VIDEO.maxSeconds}. Recortalo.`);
      }
      const cfg = await apiFetch<{ direct: boolean; prefix: string }>("/api/admin/club/video-upload");
      if (cfg.direct) {
        const ext = file.type === "video/webm" ? "webm" : "mp4";
        const base = file.name.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "video";
        const blob = await upload(`${cfg.prefix}${base}.${ext}`, file, {
          access: "public",
          handleUploadUrl: "/api/admin/club/video-upload",
          contentType: file.type,
          multipart: file.size > 4 * 1024 * 1024,
          onUploadProgress: ({ percentage }) => setPct(Math.round(percentage)),
        });
        onChange(blob.url);
      } else {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/admin/club/video-upload", { method: "POST", body: fd });
        const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
        if (!res.ok || !data?.url) throw new Error(data?.error ?? "No se pudo subir el video.");
        onChange(data.url);
      }
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
      setPct(null);
    }
  }

  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="mt-1 flex items-center gap-3">
        <div className="aspect-video w-40 shrink-0 overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100">
          {value ? (
            <video src={value} muted loop playsInline autoPlay className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full items-center justify-center text-[11px] text-neutral-400">Sin video</span>
          )}
        </div>
        <div className="flex flex-col items-start gap-1">
          <label className={"cursor-pointer rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " + (busy ? "pointer-events-none opacity-60" : "")}>
            <input type="file" accept="video/mp4,video/webm" onChange={pick} className="hidden" />
            {busy ? (pct !== null ? `Subiendo ${pct}%…` : "Preparando…") : value ? "Cambiar video" : "Subir video"}
          </label>
          {value && !busy && (
            <button type="button" onClick={() => onChange("")} className="text-xs font-medium text-red-600 hover:underline">
              Quitar
            </button>
          )}
        </div>
      </div>
      <p className="mt-1 text-xs text-neutral-500">
        MP4 (H.264) o WebM, <strong>sin sonido</strong>, de hasta {CLUB_VIDEO.maxSeconds} segundos y {Math.round(CLUB_VIDEO.maxBytes / 1024 / 1024)} MB (conviene 720p y menos de 8 MB, para que cargue rápido en el celular). No se reproduce si el cliente tiene
        activado el ahorro de datos o reducir movimiento: ahí se ve la imagen.
      </p>
    </div>
  );
}

export function ListHeader({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (d: -1 | 1) => void; onRemove: () => void; label: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label} {index + 1}
      </span>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Subir" className={smallBtn}>
          ↑
        </button>
        <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label="Bajar" className={smallBtn}>
          ↓
        </button>
        <button type="button" onClick={onRemove} className="ml-2 text-xs font-medium text-red-600 hover:underline">
          Quitar
        </button>
      </div>
    </div>
  );
}

// Varias imágenes de una vez (las suma a la lista; el tope lo pone quien la usa).
export function MultiUpload({ max, dim, label, onUploaded, onError }: { max: number; dim: number; label: string; onUploaded: (urls: string[]) => void; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, max);
    e.target.value = "";
    if (files.length === 0) return;
    onError(null);
    setBusy(true);
    try {
      const urls: string[] = [];
      for (const file of files) urls.push(await uploadImage(await downscaleImage(file, dim), file.name));
      onUploaded(urls);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <label className={"inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " + (busy ? "pointer-events-none opacity-60" : "")}>
      <input type="file" accept="image/*" multiple onChange={pick} className="hidden" />
      {busy ? "Subiendo..." : label}
    </label>
  );
}

export function ColorField({ label, value, fallback, onChange }: { label: string; value: string; fallback: string; onChange: (v: string) => void }) {
  const shown = isValidHex(value) ? value : fallback;
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="mt-1 flex items-center gap-2">
        <input type="color" value={shown} onChange={(e) => onChange(e.target.value)} className="h-10 w-12 cursor-pointer rounded border border-neutral-300 bg-white p-0.5" />
        <span className="text-xs text-neutral-500">{value ? shown.toUpperCase() : "Por defecto"}</span>
        {value && (
          <button type="button" onClick={() => onChange("")} className="text-xs font-medium text-neutral-500 underline">
            Restablecer
          </button>
        )}
      </div>
    </div>
  );
}
