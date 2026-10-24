"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { downscaleImage, uploadImage } from "@/lib/image";
import IconCropper from "@/components/IconCropper";
import ImageCropModal from "@/components/ImageCropModal";
import {
  DEFAULT_THEME_COLOR,
  DEFAULT_THEME_MODE,
  ON_ACCENT_CHOICES,
  THEME_MODES,
  type OnAccentChoice,
  type ThemeMode,
  deriveStorefrontTheme,
  isOnAccentChoice,
  isThemeMode,
  isValidHex,
  suggestOnAccent,
} from "@/lib/theme-color";
import {
  DEFAULT_STOREFRONT_FONT,
  STOREFRONT_FONT_OPTIONS,
  findStorefrontFont,
  googleFontsPreviewHref,
} from "@/lib/storefront-fonts";

// Apartado propio de /admin/configuracion (separado de "Datos del local"):
// solo lo que controla el aspecto visual de la carta online. Comparte la
// misma fila de Settings, pero solo lee/guarda estos 3 campos — así no pisa
// nada de lo que edita la otra pantalla.
interface ThemeSettings {
  storeName: string;
  coverImageUrl: string | null;
  iconUrl: string | null;
  footerImageLeftUrl: string | null;
  footerImageRightUrl: string | null;
  footerColor: string | null;
  bannersEnabled: boolean;
  banners: string[];
  themeColor: string;
  themeFont: string;
  themeOnAccent: string;
  themeMode: string;
}

const MAX_BANNERS = 8;
// Todos los banners miden exactamente 1500×500 px (3:1); cualquier otra
// medida se rechaza al subir.
const BANNER_W = 1500;
const BANNER_H = 500;
// Por debajo del límite de body de las funciones serverless (~4,5 MB).
const MAX_BANNER_BYTES = 4 * 1024 * 1024;

function readImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("El archivo no es una imagen válida."));
    };
    img.src = url;
  });
}

export default function PersonalizacionClient() {
  const [storeName, setStoreName] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [iconUrl, setIconUrl] = useState("");
  const [footerImageLeftUrl, setFooterImageLeftUrl] = useState("");
  const [footerImageRightUrl, setFooterImageRightUrl] = useState("");
  const [footerImageToCrop, setFooterImageToCrop] = useState<{
    file: File;
    side: "left" | "right";
  } | null>(null);
  const [footerColor, setFooterColor] = useState("");
  const [bannersEnabled, setBannersEnabled] = useState(false);
  const [banners, setBanners] = useState<string[]>([]);
  const [themeColor, setThemeColor] = useState(DEFAULT_THEME_COLOR);
  const [themeFont, setThemeFont] = useState(DEFAULT_STOREFRONT_FONT);
  const [themeOnAccent, setThemeOnAccent] = useState<OnAccentChoice>("white");
  const [themeMode, setThemeMode] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [iconToCrop, setIconToCrop] = useState<File | null>(null);

  useEffect(() => {
    apiFetch<ThemeSettings>("/api/admin/settings")
      .then((settings) => {
        setStoreName(settings.storeName);
        setCoverImageUrl(settings.coverImageUrl ?? "");
        setIconUrl(settings.iconUrl ?? "");
        setFooterImageLeftUrl(settings.footerImageLeftUrl ?? "");
        setFooterImageRightUrl(settings.footerImageRightUrl ?? "");
        setFooterColor(settings.footerColor ?? "");
        setBannersEnabled(!!settings.bannersEnabled);
        setBanners(Array.isArray(settings.banners) ? settings.banners : []);
        setThemeColor(settings.themeColor || DEFAULT_THEME_COLOR);
        setThemeFont(settings.themeFont || DEFAULT_STOREFRONT_FONT);
        setThemeOnAccent(
          isOnAccentChoice(settings.themeOnAccent) ? settings.themeOnAccent : "white"
        );
        setThemeMode(isThemeMode(settings.themeMode) ? settings.themeMode : DEFAULT_THEME_MODE);
      })
      .catch((err: ApiError) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleCoverFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo
    if (!file) return;
    setUploadErr(null);
    setUploading(true);
    try {
      const url = await uploadImage(
        await downscaleImage(file, 1600),
        file.name
      );
      setCoverImageUrl(url);
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function handleIconFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadErr(null);
    setIconToCrop(file); // abre el editor; la subida real pasa por handleIconCropped
  }

  async function handleIconCropped(blob: Blob) {
    setIconToCrop(null);
    setUploadErr(null);
    setUploading(true);
    try {
      const url = await uploadImage(blob, "icono.webp");
      setIconUrl(url);
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function handleFooterImageFile(
    side: "left" | "right",
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadErr(null);
    setFooterImageToCrop({ file, side }); // abre el editor; la subida pasa por handleFooterImageCropped
  }

  async function handleFooterImageCropped(blob: Blob) {
    const side = footerImageToCrop?.side;
    setFooterImageToCrop(null);
    if (!side) return;
    setUploadErr(null);
    setUploading(true);
    try {
      const url = await uploadImage(blob, `pie-${side}.webp`);
      if (side === "left") setFooterImageLeftUrl(url);
      else setFooterImageRightUrl(url);
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  // Los banners no se recortan ni se achican: solo se acepta una imagen que ya
  // mida exactamente 1500×500 px y se sube tal cual.
  async function handleBannerFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadErr(null);
    setUploading(true);
    try {
      const size = await readImageSize(file);
      if (size.width !== BANNER_W || size.height !== BANNER_H) {
        throw new Error(
          `El banner debe medir exactamente ${BANNER_W}×${BANNER_H} px. Esta imagen mide ${size.width}×${size.height} px.`
        );
      }
      if (file.size > MAX_BANNER_BYTES) {
        throw new Error("El banner pesa más de 4 MB. Exportalo más liviano.");
      }
      const url = await uploadImage(file, "banner");
      setBanners((prev) => [...prev, url].slice(0, MAX_BANNERS));
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function moveBanner(index: number, delta: -1 | 1) {
    setBanners((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  // Preview en vivo: misma fórmula que usa el storefront real
  // (src/lib/theme-color.ts), así lo que se ve acá es exactamente lo que va
  // a ver el cliente.
  const preview = useMemo(
    () => deriveStorefrontTheme(themeColor, themeOnAccent),
    [themeColor, themeOnAccent]
  );
  const suggestedOnAccent = useMemo(() => suggestOnAccent(themeColor), [themeColor]);
  const previewFont = findStorefrontFont(themeFont);

  // Carga el CSS de Google Fonts de la tipografía elegida solo para esta
  // vista previa (la carta real del cliente usa next/font, autohosteado).
  useEffect(() => {
    const id = "storefront-font-preview-link";
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = googleFontsPreviewHref(themeFont);
  }, [themeFont]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);
    setSaving(true);
    try {
      await apiFetch("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          coverImageUrl: coverImageUrl.trim() || null,
          iconUrl: iconUrl.trim() || null,
          footerImageLeftUrl: footerImageLeftUrl.trim() || null,
          footerImageRightUrl: footerImageRightUrl.trim() || null,
          footerColor: isValidHex(footerColor) ? footerColor : null,
          bannersEnabled,
          banners,
          themeColor: isValidHex(themeColor) ? themeColor : undefined,
          themeFont,
          themeOnAccent,
          themeMode,
        }),
      });
      setSuccess(true);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-neutral-500">Cargando...</p>;

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Personalización</h2>
      <p className="mb-6 max-w-xl text-sm text-neutral-600">
        Portada, color de marca y tipografía de /menu, /checkout y el
        seguimiento del pedido — para que tu carta se diferencie de la de
        otros locales en Blend.
      </p>
      <form
        onSubmit={handleSubmit}
        className="flex max-w-xl flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-col gap-2 border-b border-neutral-100 pb-4">
          <label className="text-sm font-medium text-neutral-700">
            Foto de portada
          </label>
          <p className="-mt-1 text-xs text-neutral-500">
            Banner que se muestra arriba de todo en /menu, atrás del nombre
            del local y el selector de Retiro/Envío.
          </p>
          <div className="flex items-start gap-4">
            {coverImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={coverImageUrl}
                alt=""
                className="h-24 w-40 shrink-0 rounded-lg border border-neutral-200 object-cover"
              />
            ) : (
              <div className="flex h-24 w-40 shrink-0 items-center justify-center rounded-lg border border-dashed border-neutral-300 text-center text-xs text-neutral-400">
                Sin portada
              </div>
            )}
            <div className="flex flex-1 flex-col gap-2">
              <label
                className={
                  "inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " +
                  (uploading ? "pointer-events-none opacity-60" : "")
                }
              >
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleCoverFile}
                  className="hidden"
                />
                {uploading
                  ? "Subiendo..."
                  : coverImageUrl
                    ? "Cambiar portada"
                    : "Subir portada"}
              </label>
              {coverImageUrl && (
                <button
                  type="button"
                  onClick={() => setCoverImageUrl("")}
                  className="w-fit text-xs font-medium text-red-600 hover:underline"
                >
                  Quitar portada
                </button>
              )}
              {uploadErr && <p className="text-xs text-red-600">{uploadErr}</p>}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-b border-neutral-100 pb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <label className="text-sm font-medium text-neutral-700">
                Banners de la carta
              </label>
              <p className="mt-1 text-xs text-neutral-500">
                Franjas bajas del ancho de la carta, debajo de la portada de
                /menu: flyers o promos. La imagen tiene que medir exactamente{" "}
                {BANNER_W}×{BANNER_H} px (PNG, JPG o WebP); con otra medida no
                se sube. El cliente los desliza con el dedo para pasar de uno
                a otro (y también avanzan solos). Podés cargar hasta{" "}
                {MAX_BANNERS}.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={bannersEnabled}
              aria-label="Mostrar banners en la carta"
              onClick={() => setBannersEnabled((v) => !v)}
              className={
                "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition " +
                (bannersEnabled ? "bg-brand-600" : "bg-neutral-300")
              }
            >
              <span
                className={
                  "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " +
                  (bannersEnabled ? "left-[22px]" : "left-0.5")
                }
              />
            </button>
          </div>

          {banners.length > 0 && (
            <ul className="flex flex-col gap-2">
              {banners.map((url, i) => (
                <li
                  key={`${i}-${url}`}
                  className="flex items-center gap-3 rounded-lg border border-neutral-200 p-2"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt=""
                    className="aspect-[3/1] w-40 shrink-0 rounded-md object-cover"
                  />
                  <span className="flex-1 text-xs text-neutral-500">
                    Banner {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => moveBanner(i, -1)}
                    disabled={i === 0}
                    aria-label="Mover antes"
                    className="rounded border border-neutral-300 px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => moveBanner(i, 1)}
                    disabled={i === banners.length - 1}
                    aria-label="Mover después"
                    className="rounded border border-neutral-300 px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-50 disabled:opacity-30"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => setBanners((prev) => prev.filter((_, j) => j !== i))}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
          )}

          {banners.length < MAX_BANNERS && (
            <label
              className={
                "inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " +
                (uploading ? "pointer-events-none opacity-60" : "")
              }
            >
              <input
                type="file"
                accept="image/*"
                onChange={handleBannerFile}
                className="hidden"
              />
              {uploading ? "Subiendo..." : "+ Agregar banner"}
            </label>
          )}
          {bannersEnabled && banners.length === 0 && (
            <p className="text-xs text-amber-600">
              Todavía no cargaste ningún banner: no se va a mostrar nada.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-b border-neutral-100 pb-4">
          <label className="text-sm font-medium text-neutral-700">
            Ícono de la app
          </label>
          <p className="-mt-1 text-xs text-neutral-500">
            Se usa cuando un cliente instala tu carta en la pantalla de
            inicio del celular. Subí una imagen cuadrada — mientras no subas
            una, se genera un ícono automático con la inicial del local
            sobre tu color de marca.
          </p>
          <div className="flex items-start gap-4">
            {iconUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={iconUrl}
                alt=""
                className="h-20 w-20 shrink-0 rounded-xl border border-neutral-200 object-cover"
              />
            ) : (
              <div
                className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-neutral-200 text-2xl font-bold"
                style={{
                  backgroundColor: isValidHex(themeColor) ? themeColor : DEFAULT_THEME_COLOR,
                  color: themeOnAccent === "black" ? "#171717" : "#ffffff",
                }}
              >
                {(storeName.trim()[0] ?? "B").toUpperCase()}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <label
                className={
                  "inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 " +
                  (uploading ? "pointer-events-none opacity-60" : "")
                }
              >
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleIconFile}
                  className="hidden"
                />
                {uploading ? "Subiendo..." : iconUrl ? "Cambiar ícono" : "Subir ícono"}
              </label>
              {iconUrl && (
                <button
                  type="button"
                  onClick={() => setIconUrl("")}
                  className="w-fit text-xs font-medium text-red-600 hover:underline"
                >
                  Quitar ícono (volver al automático)
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-b border-neutral-100 pb-4">
          <label className="text-sm font-medium text-neutral-700">
            Personajes del pie de página
          </label>
          <p className="-mt-1 text-xs text-neutral-500">
            Se apoyan a cada lado del pie de página de /menu, sobre tu color
            de marca. Subí fotos con fondo transparente (PNG) para que se
            vean recortadas, como un personaje o un producto flotando.
          </p>
          <div className="flex flex-wrap gap-6">
            <FooterImageSlot
              label="Izquierda"
              imageUrl={footerImageLeftUrl}
              themeColor={isValidHex(footerColor) ? footerColor : themeColor}
              uploading={uploading}
              onUpload={(e) => handleFooterImageFile("left", e)}
              onRemove={() => setFooterImageLeftUrl("")}
            />
            <FooterImageSlot
              label="Derecha"
              imageUrl={footerImageRightUrl}
              themeColor={isValidHex(footerColor) ? footerColor : themeColor}
              uploading={uploading}
              onUpload={(e) => handleFooterImageFile("right", e)}
              onRemove={() => setFooterImageRightUrl("")}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 border-b border-neutral-100 pb-4">
          <label className="text-sm font-medium text-neutral-700">
            Color del pie de página
          </label>
          <p className="-mt-1 text-xs text-neutral-500">
            Por default usa tu color de marca. Elegí otro acá si tu marca
            tiene más de un color característico.
          </p>
          <div className="mt-1 flex items-center gap-2">
            <input
              type="color"
              value={isValidHex(footerColor) ? footerColor : themeColor}
              onChange={(e) => setFooterColor(e.target.value)}
              className="h-10 w-14 cursor-pointer rounded border border-neutral-300 p-1"
            />
            <input
              value={footerColor}
              onChange={(e) => setFooterColor(e.target.value.trim())}
              placeholder={themeColor}
              maxLength={7}
              className="w-28 rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm focus:border-brand-500 focus:outline-none"
            />
            {footerColor && (
              <button
                type="button"
                onClick={() => setFooterColor("")}
                className="text-xs font-medium text-neutral-500 hover:underline"
              >
                Usar color de marca
              </button>
            )}
          </div>
          {footerColor && !isValidHex(footerColor) && (
            <span className="text-xs text-red-600">
              Formato inválido, usá #rrggbb.
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-neutral-700">
              Color de marca
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={isValidHex(themeColor) ? themeColor : DEFAULT_THEME_COLOR}
                onChange={(e) => setThemeColor(e.target.value)}
                className="h-10 w-14 cursor-pointer rounded border border-neutral-300 p-1"
              />
              <input
                value={themeColor}
                onChange={(e) => setThemeColor(e.target.value.trim())}
                placeholder="#c92a2a"
                maxLength={7}
                className="w-28 rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm focus:border-brand-500 focus:outline-none"
              />
            </div>
            {!isValidHex(themeColor) && (
              <span className="text-xs text-red-600">
                Formato inválido, usá #rrggbb.
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-neutral-700">
              Tipografía
            </label>
            <select
              value={themeFont}
              onChange={(e) => setThemeFont(e.target.value)}
              className="rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-500 focus:outline-none"
            >
              {STOREFRONT_FONT_OPTIONS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label} — {f.description}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-neutral-700">
              Color secundario (texto sobre el color de marca)
            </label>
            <div className="flex w-56 overflow-hidden rounded-lg border border-neutral-300">
              {ON_ACCENT_CHOICES.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  onClick={() => setThemeOnAccent(choice)}
                  className={
                    "flex-1 px-4 py-2 text-center text-sm font-medium transition " +
                    (themeOnAccent === choice
                      ? "bg-brand-600 text-white"
                      : "bg-white text-neutral-600 hover:bg-neutral-50")
                  }
                >
                  {choice === "white" ? "Blanco" : "Negro"}
                </button>
              ))}
            </div>
            <span className="text-xs text-neutral-400">
              Sugerido para este color: {suggestedOnAccent === "white" ? "blanco" : "negro"}.
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-neutral-700">
              Tema con el que arranca la carta
            </label>
            <div className="flex gap-2">
              {THEME_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setThemeMode(mode)}
                  aria-pressed={themeMode === mode}
                  className={
                    "flex w-32 flex-col gap-2 rounded-lg border p-2 text-left transition " +
                    (themeMode === mode
                      ? "border-brand-600 ring-2 ring-brand-600/30"
                      : "border-neutral-300 hover:border-neutral-400")
                  }
                >
                  <span
                    className="flex h-12 flex-col justify-center gap-1 rounded-md border px-2"
                    style={
                      mode === "dark"
                        ? { backgroundColor: "#0c0c0e", borderColor: "#2d2d34" }
                        : { backgroundColor: "#fafaf9", borderColor: "#e7e5e4" }
                    }
                  >
                    <span
                      className="h-1.5 w-10 rounded-full"
                      style={{ backgroundColor: mode === "dark" ? "#f5f5f5" : "#1c1917" }}
                    />
                    <span
                      className="h-1.5 w-6 rounded-full"
                      style={{
                        backgroundColor: isValidHex(themeColor) ? themeColor : DEFAULT_THEME_COLOR,
                      }}
                    />
                  </span>
                  <span className="text-sm font-medium text-neutral-700">
                    {mode === "dark" ? "Oscuro" : "Claro"}
                  </span>
                </button>
              ))}
            </div>
            <span className="text-xs text-neutral-400">
              Es el tema que ve un cliente la primera vez. Después puede
              cambiarlo con el ícono de luna/sol de la carta y se le recuerda
              su elección.
            </span>
          </div>
        </div>

        {/* Preview: misma fórmula de color que el storefront real. */}
        <div
          className="flex flex-wrap items-center gap-4 rounded-xl border p-4"
          style={{
            fontFamily: `"${previewFont.label}", sans-serif`,
            backgroundColor: themeMode === "dark" ? "#0c0c0e" : "#fafaf9",
            borderColor: themeMode === "dark" ? "#2d2d34" : "#e7e5e4",
          }}
        >
          <div className="flex flex-col gap-1">
            <span
              className="text-lg font-bold"
              style={{ color: `rgb(${preview["--s-accent-solid"]})` }}
            >
              {storeName || "Tu local"}
            </span>
            <span
              className="text-sm"
              style={{ color: themeMode === "dark" ? "#a1a1aa" : "#78716c" }}
            >
              Así se ve tu color y tu tipografía en la carta.
            </span>
          </div>
          <button
            type="button"
            className="rounded-lg px-4 py-2 font-semibold"
            style={{
              backgroundColor: `rgb(${preview["--s-accent-solid"]})`,
              color: `rgb(${preview["--s-on-accent"]})`,
            }}
          >
            Agregar al carrito
          </button>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {success && (
          <p className="text-sm text-green-600">Personalización guardada.</p>
        )}

        <button
          type="submit"
          disabled={saving || !isValidHex(themeColor)}
          className="mt-2 w-fit rounded-lg bg-brand-600 px-4 py-3 font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? "Guardando..." : "Guardar cambios"}
        </button>
      </form>

      {iconToCrop && (
        <IconCropper
          file={iconToCrop}
          onCancel={() => setIconToCrop(null)}
          onConfirm={handleIconCropped}
        />
      )}

      {footerImageToCrop && (
        <ImageCropModal
          file={footerImageToCrop.file}
          onCancel={() => setFooterImageToCrop(null)}
          onConfirm={handleFooterImageCropped}
        />
      )}
    </div>
  );
}

function FooterImageSlot({
  label,
  imageUrl,
  themeColor,
  uploading,
  onUpload,
  onRemove,
}: {
  label: string;
  imageUrl: string;
  themeColor: string;
  uploading: boolean;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-neutral-500">{label}</span>
      <div
        className="flex h-32 w-24 shrink-0 items-end justify-center overflow-hidden rounded-lg border border-neutral-200"
        style={{
          backgroundColor: isValidHex(themeColor) ? themeColor : DEFAULT_THEME_COLOR,
        }}
      >
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="" className="h-full w-full object-contain" />
        ) : (
          <span className="mb-3 px-2 text-center text-[10px] text-white/70">
            Sin imagen
          </span>
        )}
      </div>
      <label
        className={
          "inline-flex w-fit cursor-pointer items-center rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 " +
          (uploading ? "pointer-events-none opacity-60" : "")
        }
      >
        <input type="file" accept="image/*" onChange={onUpload} className="hidden" />
        {uploading ? "Subiendo..." : imageUrl ? "Cambiar" : "Subir foto"}
      </label>
      {imageUrl && (
        <button
          type="button"
          onClick={onRemove}
          className="w-fit text-xs font-medium text-red-600 hover:underline"
        >
          Quitar
        </button>
      )}
    </div>
  );
}
