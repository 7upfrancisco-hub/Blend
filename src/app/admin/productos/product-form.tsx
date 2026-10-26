"use client";

import { useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { uploadImage } from "@/lib/image";
import ImageCropModal from "@/components/ImageCropModal";
import type { ModifierGroupDTO, ProductVariantDTO } from "@/types";

// Proporción fija de la foto de producto en toda la carta (tarjeta y
// detalle) — el recorte al subir usa esta misma proporción, ver
// src/app/menu/menu-client.tsx.
const PRODUCT_IMAGE_ASPECT = 4 / 3;

export interface AdminCategory {
  id: string;
  name: string;
}

export interface AdminProduct {
  id: string;
  name: string;
  description: string | null;
  price: number;
  discountPrice: number | null;
  imageUrl: string | null;
  order: number;
  available: boolean;
  availableDelivery: boolean;
  availablePickup: boolean;
  categoryId: string;
  modifierGroups: ModifierGroupDTO[];
  variants?: ProductVariantDTO[];
  variantLabel?: string | null;
}

// Una variante en el formulario: el precio va como texto del casillero.
interface VariantDraft {
  id?: string;
  name: string;
  price: string;
  active: boolean;
}

interface Props {
  categories: AdminCategory[];
  modifierGroups: ModifierGroupDTO[];
  initial: AdminProduct | null;
  onSaved: () => void;
  onCancel: () => void;
}

export default function ProductForm({
  categories,
  modifierGroups,
  initial,
  onSaved,
  onCancel,
}: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState<string>(
    initial?.price != null ? String(initial.price) : ""
  );
  const [discountPrice, setDiscountPrice] = useState<string>(
    initial?.discountPrice != null ? String(initial.discountPrice) : ""
  );
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl ?? "");
  const [categoryId, setCategoryId] = useState(
    initial?.categoryId ?? categories[0]?.id ?? ""
  );
  const [available, setAvailable] = useState(initial?.available ?? true);
  const [availableDelivery, setAvailableDelivery] = useState(
    initial?.availableDelivery ?? true
  );
  const [availablePickup, setAvailablePickup] = useState(
    initial?.availablePickup ?? true
  );
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(
    initial?.modifierGroups.map((g) => g.id) ?? []
  );
  // Mínimo/máximo propios de este producto por grupo, como texto de los
  // casilleros ("" = usar el del grupo).
  const [limits, setLimits] = useState<Record<string, { min: string; max: string }>>(
    () =>
      Object.fromEntries(
        (initial?.modifierGroups ?? []).map((g) => [
          g.id,
          {
            min: g.minOverride != null ? String(g.minOverride) : "",
            max: g.maxOverride != null ? String(g.maxOverride) : "",
          },
        ])
      )
  );
  // Precios por variante (Simple / Doble / Triple). Sin filas, el producto tiene
  // un solo precio como siempre.
  const [variants, setVariants] = useState<VariantDraft[]>(() =>
    (initial?.variants ?? []).map((v) => ({
      id: v.id,
      name: v.name,
      price: String(v.price),
      active: v.active,
    }))
  );
  const [variantLabel, setVariantLabel] = useState(initial?.variantLabel ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo
    if (!file) return;
    setUploadErr(null);
    setCropFile(file);
  }

  async function handleCropConfirm(blob: Blob) {
    if (!cropFile) return;
    setCropFile(null);
    setUploading(true);
    try {
      const url = await uploadImage(blob, cropFile.name);
      setImageUrl(url);
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function toggleGroup(groupId: string) {
    setSelectedGroupIds((prev) =>
      prev.includes(groupId)
        ? prev.filter((id) => id !== groupId)
        : [...prev, groupId]
    );
  }

  function updateVariant(index: number, patch: Partial<VariantDraft>) {
    setVariants((prev) => prev.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  }

  function moveVariant(index: number, direction: -1 | 1) {
    setVariants((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function setLimit(groupId: string, field: "min" | "max", value: string) {
    // Solo dígitos: el casillero vacío significa "usar el del grupo".
    const clean = value.replace(/\D/g, "").slice(0, 2);
    setLimits((prev) => ({
      ...prev,
      [groupId]: { min: prev[groupId]?.min ?? "", max: prev[groupId]?.max ?? "", [field]: clean },
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const hasVariants = variants.length > 0;
    for (const v of variants) {
      const n = Number(v.price);
      if (!v.name.trim() || !v.price.trim() || !Number.isFinite(n) || n <= 0) {
        setError("Cada variante necesita un nombre y un precio válido.");
        return;
      }
    }
    // Con variantes, el precio del producto es el de la más barata activa (lo
    // calcula también el servidor).
    const activePrices = variants.filter((v) => v.active).map((v) => Number(v.price));
    if (hasVariants && activePrices.length === 0) {
      setError("Dejá al menos una variante activa.");
      return;
    }
    const numericPrice = hasVariants ? Math.min(...activePrices) : Number(price);
    if (!hasVariants && (!price.trim() || !Number.isFinite(numericPrice) || numericPrice <= 0)) {
      setError("Ingresá un precio válido.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const base = {
        name,
        description: description.trim() || undefined,
        price: numericPrice,
        categoryId,
        available,
        availableDelivery,
        availablePickup,
        variants: variants.map((v) => ({
          id: v.id,
          name: v.name.trim(),
          price: Number(v.price),
          active: v.active,
        })),
        variantLabel: hasVariants ? variantLabel.trim() || null : null,
        modifierGroupIds: selectedGroupIds,
        modifierLimits: selectedGroupIds.map((groupId) => {
          const l = limits[groupId];
          return {
            groupId,
            min: l?.min ? Number(l.min) : l?.min === "0" ? 0 : null,
            max: l?.max ? Number(l.max) : l?.max === "0" ? 0 : null,
          };
        }),
      };
      if (initial) {
        await apiFetch(`/api/admin/products/${initial.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...base,
            discountPrice: !hasVariants && discountPrice.trim() ? Number(discountPrice) : null,
            imageUrl: imageUrl.trim() || null,
          }),
        });
      } else {
        await apiFetch("/api/admin/products", {
          method: "POST",
          body: JSON.stringify({
            ...base,
            discountPrice: !hasVariants && discountPrice.trim() ? Number(discountPrice) : undefined,
            imageUrl: imageUrl.trim() || undefined,
          }),
        });
      }
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <form
      onSubmit={handleSubmit}
      className="mb-8 flex flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
    >
      <h3 className="font-semibold text-neutral-900">
        {initial ? "Editar producto" : "Nuevo producto"}
      </h3>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">Nombre</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Categoría
          </label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-sm font-medium text-neutral-700">
          Descripción
        </label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
        />
      </div>

      {variants.length === 0 && (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Precio
          </label>
          <input
            type="number"
            step="1"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            onFocus={(e) => e.target.select()}
            placeholder="0"
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Precio con descuento
          </label>
          <input
            type="number"
            step="1"
            value={discountPrice}
            onChange={(e) => setDiscountPrice(e.target.value)}
            onFocus={(e) => e.target.select()}
            placeholder="Opcional"
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
      </div>
      )}

      <div className="rounded-lg border border-neutral-200 px-3 py-3">
        <p className="text-sm font-medium text-neutral-700">Precios por variante</p>
        <p className="mt-0.5 text-xs text-neutral-500">
          Para productos con varios precios (simple / doble / triple, chico / grande). El
          cliente elige una y su precio reemplaza al del producto; los adicionales se suman
          encima. La carta muestra &quot;Desde&quot; el precio más bajo. Si no cargás
          variantes, el producto tiene un solo precio.
        </p>
        {variants.length > 0 && (
          <>
            <div className="mt-3 flex flex-col gap-1">
              <label className="text-xs font-medium text-neutral-600">
                Título de la elección (opcional)
              </label>
              <input
                value={variantLabel}
                onChange={(e) => setVariantLabel(e.target.value.slice(0, 60))}
                placeholder="Ej.: Cantidad de medallones"
                className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
              />
            </div>
            <div className="mt-3 flex flex-col gap-2">
              {variants.map((v, index) => (
                <div key={v.id ?? `new-${index}`} className="flex flex-wrap items-center gap-2">
                  <input
                    value={v.name}
                    onChange={(e) => updateVariant(index, { name: e.target.value.slice(0, 40) })}
                    placeholder="Nombre (Simple, Doble...)"
                    className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                  />
                  <input
                    type="number"
                    step="1"
                    value={v.price}
                    onChange={(e) => updateVariant(index, { price: e.target.value })}
                    onFocus={(e) => e.target.select()}
                    placeholder="Precio"
                    className="w-28 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                  />
                  <label className="flex items-center gap-1.5 text-xs text-neutral-600">
                    <input
                      type="checkbox"
                      checked={v.active}
                      onChange={(e) => updateVariant(index, { active: e.target.checked })}
                    />
                    Activa
                  </label>
                  <button
                    type="button"
                    onClick={() => moveVariant(index, -1)}
                    disabled={index === 0}
                    aria-label="Subir"
                    className="rounded border border-neutral-300 px-1.5 text-sm text-neutral-600 disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => moveVariant(index, 1)}
                    disabled={index === variants.length - 1}
                    aria-label="Bajar"
                    className="rounded border border-neutral-300 px-1.5 text-sm text-neutral-600 disabled:opacity-30"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => setVariants((prev) => prev.filter((_, i) => i !== index))}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Quitar
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        <button
          type="button"
          onClick={() =>
            setVariants((prev) => [
              ...prev,
              {
                name: "",
                // La primera variante arranca con el precio que ya tenía el producto.
                price: prev.length === 0 ? price : "",
                active: true,
              },
            ])
          }
          disabled={variants.length >= 12}
          className="mt-3 w-fit rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
        >
          + Agregar variante
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <label className="text-sm font-medium text-neutral-700">Imagen</label>
        <p className="-mt-1 text-xs text-neutral-500">
          Formato fijo (4:3) en toda la carta — al subir una foto vas a poder
          ajustar qué parte se recorta.
        </p>
        <div className="flex items-start gap-4">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl}
              alt=""
              className="aspect-[4/3] w-32 shrink-0 rounded-lg border border-neutral-200 object-cover"
            />
          ) : (
            <div className="flex aspect-[4/3] w-32 shrink-0 items-center justify-center rounded-lg border border-dashed border-neutral-300 text-center text-xs text-neutral-400">
              Sin imagen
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
                onChange={handleFile}
                className="hidden"
              />
              {uploading
                ? "Subiendo..."
                : imageUrl
                  ? "Cambiar imagen"
                  : "Subir imagen"}
            </label>
            {imageUrl && (
              <button
                type="button"
                onClick={() => setImageUrl("")}
                className="w-fit text-xs font-medium text-red-600 hover:underline"
              >
                Quitar imagen
              </button>
            )}
            {uploadErr && <p className="text-xs text-red-600">{uploadErr}</p>}
            <input
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="o pegá una URL: https://..."
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-6">
        <label className="flex items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={available}
            onChange={(e) => setAvailable(e.target.checked)}
          />
          Visible en la carta (con stock)
        </label>
        <label className="flex items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={availableDelivery}
            onChange={(e) => setAvailableDelivery(e.target.checked)}
          />
          Disponible en delivery
        </label>
        <label className="flex items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={availablePickup}
            onChange={(e) => setAvailablePickup(e.target.checked)}
          />
          Disponible en retiro
        </label>
      </div>

      {modifierGroups.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium text-neutral-700">
            Adicionales asignados
          </p>
          <div className="space-y-2">
            {modifierGroups.map((group) => {
              const selected = selectedGroupIds.includes(group.id);
              const l = limits[group.id];
              return (
                <div
                  key={group.id}
                  className="rounded-lg border border-neutral-200 px-3 py-2"
                >
                  <label className="flex items-center gap-2 text-sm text-neutral-700">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleGroup(group.id)}
                    />
                    <span className="font-medium">{group.name}</span>
                    <span className="text-xs text-neutral-400">
                      (el grupo pide de {group.min} a {group.max})
                    </span>
                  </label>
                  {selected && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 pl-6 text-sm text-neutral-600">
                      <span className="text-xs text-neutral-500">
                        Cantidad a elegir en este producto:
                      </span>
                      <label className="flex items-center gap-1.5">
                        Mínimo
                        <input
                          inputMode="numeric"
                          value={l?.min ?? ""}
                          onChange={(e) => setLimit(group.id, "min", e.target.value)}
                          placeholder={String(group.min)}
                          className="w-14 rounded-md border border-neutral-300 px-2 py-1 text-center focus:border-brand-500 focus:outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        Máximo
                        <input
                          inputMode="numeric"
                          value={l?.max ?? ""}
                          onChange={(e) => setLimit(group.id, "max", e.target.value)}
                          placeholder={String(group.max)}
                          className="w-14 rounded-md border border-neutral-300 px-2 py-1 text-center focus:border-brand-500 focus:outline-none"
                        />
                      </label>
                      <span className="text-xs text-neutral-400">
                        Vacío = usa lo del grupo
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={saving || !name.trim() || !categoryId}
          className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
        >
          {initial ? "Guardar cambios" : "Crear producto"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-neutral-500 hover:underline"
        >
          Cancelar
        </button>
      </div>
    </form>
    {cropFile && (
      <ImageCropModal
        file={cropFile}
        aspect={PRODUCT_IMAGE_ASPECT}
        onCancel={() => setCropFile(null)}
        onConfirm={handleCropConfirm}
      />
    )}
    </>
  );
}
