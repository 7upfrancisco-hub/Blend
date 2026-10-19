"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { downscaleImage, uploadImage } from "@/lib/image";
import QrInstalar from "./qr-instalar";

interface Settings {
  tenantSlug: string | null;
  storeName: string;
  storePhone: string | null;
  storeAddress: string | null;
  instagramHandle: string | null;
  tiktokHandle: string | null;
  deliveryFee: number;
  prepTimeDeliveryMinutes: number;
  prepTimePickupMinutes: number;
  dayCutoffMinutes?: number;
  storeOpen: boolean;
  closedTitle: string | null;
  closedMessage: string | null;
  closedImageUrl: string | null;
}

export default function ConfiguracionClient() {
  const [storeName, setStoreName] = useState("");
  const [storePhone, setStorePhone] = useState("");
  const [storeAddress, setStoreAddress] = useState("");
  const [instagramHandle, setInstagramHandle] = useState("");
  const [tiktokHandle, setTiktokHandle] = useState("");
  const [deliveryFee, setDeliveryFee] = useState(0);
  const [prepDelivery, setPrepDelivery] = useState(10);
  const [prepPickup, setPrepPickup] = useState(10);
  const [dayCutoff, setDayCutoff] = useState(0);
  const [storeOpen, setStoreOpen] = useState(true);
  const [closedTitle, setClosedTitle] = useState("");
  const [closedMessage, setClosedMessage] = useState("");
  const [closedImageUrl, setClosedImageUrl] = useState("");
  const [tenantSlug, setTenantSlug] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<Settings>("/api/admin/settings")
      .then((settings) => {
        setTenantSlug(settings.tenantSlug);
        setStoreName(settings.storeName);
        setStorePhone(settings.storePhone ?? "");
        setStoreAddress(settings.storeAddress ?? "");
        setInstagramHandle(settings.instagramHandle ?? "");
        setTiktokHandle(settings.tiktokHandle ?? "");
        setDeliveryFee(settings.deliveryFee);
        setPrepDelivery(settings.prepTimeDeliveryMinutes ?? 10);
        setPrepPickup(settings.prepTimePickupMinutes ?? 10);
        setDayCutoff(settings.dayCutoffMinutes ?? 0);
        setStoreOpen(settings.storeOpen);
        setClosedTitle(settings.closedTitle ?? "");
        setClosedMessage(settings.closedMessage ?? "");
        setClosedImageUrl(settings.closedImageUrl ?? "");
      })
      .catch((err: ApiError) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleClosedImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const url = await uploadImage(await downscaleImage(file), file.name);
      setClosedImageUrl(url);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);
    setSaving(true);
    try {
      await apiFetch("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          storeName,
          storePhone: storePhone.trim() || undefined,
          storeAddress: storeAddress.trim() || undefined,
          instagramHandle: instagramHandle.trim() || undefined,
          tiktokHandle: tiktokHandle.trim() || undefined,
          deliveryFee,
          prepTimeDeliveryMinutes: prepDelivery,
          prepTimePickupMinutes: prepPickup,
          dayCutoffMinutes: dayCutoff,
          storeOpen,
          closedTitle: closedTitle.trim() || undefined,
          closedMessage: closedMessage.trim() || undefined,
          closedImageUrl: closedImageUrl.trim() || null,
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
      <h2 className="mb-6 text-2xl font-bold text-navy-900">
        Datos del local
      </h2>
      <form
        onSubmit={handleSubmit}
        className="flex max-w-xl flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
      >
        <div
          className={
            "flex flex-col gap-3 rounded-xl border p-4 " +
            (storeOpen
              ? "border-green-200 bg-green-50"
              : "border-red-200 bg-red-50")
          }
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-neutral-900">
                {storeOpen ? "Local abierto" : "Local cerrado"}
              </p>
              <p className="text-sm text-neutral-600">
                {storeOpen
                  ? "Los clientes ven el menú normalmente."
                  : "Los clientes ven primero una pantalla de cerrado (pueden entrar al menú igual)."}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={storeOpen}
              onClick={() => setStoreOpen((v) => !v)}
              className={
                "relative h-7 w-12 shrink-0 rounded-full transition " +
                (storeOpen ? "bg-green-500" : "bg-neutral-300")
              }
            >
              <span
                className={
                  "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition " +
                  (storeOpen ? "left-[22px]" : "left-0.5")
                }
              />
            </button>
          </div>

          {!storeOpen && (
            <div className="flex flex-col gap-3 border-t border-red-200 pt-3">
              <div className="flex flex-col gap-1">
                <label className="text-sm font-medium text-neutral-700">
                  Título del cartel
                </label>
                <input
                  value={closedTitle}
                  onChange={(e) => setClosedTitle(e.target.value)}
                  placeholder="Estamos cerrados"
                  className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-sm font-medium text-neutral-700">
                  Mensaje (horarios, cuándo vuelven, etc.)
                </label>
                <textarea
                  value={closedMessage}
                  onChange={(e) => setClosedMessage(e.target.value)}
                  rows={3}
                  placeholder="Abrimos de martes a domingo de 20 a 00 hs."
                  className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium text-neutral-700">
                  Foto del cartel (opcional)
                </label>
                <div className="flex items-start gap-4">
                  {closedImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={closedImageUrl}
                      alt=""
                      className="h-24 w-32 shrink-0 rounded-lg border border-neutral-200 object-cover"
                    />
                  ) : (
                    <div className="flex h-24 w-32 shrink-0 items-center justify-center rounded-lg border border-dashed border-neutral-300 text-center text-xs text-neutral-400">
                      Sin foto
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
                        onChange={handleClosedImage}
                        className="hidden"
                      />
                      {uploading
                        ? "Subiendo..."
                        : closedImageUrl
                          ? "Cambiar foto"
                          : "Subir foto"}
                    </label>
                    {closedImageUrl && (
                      <button
                        type="button"
                        onClick={() => setClosedImageUrl("")}
                        className="w-fit text-xs font-medium text-red-600 hover:underline"
                      >
                        Quitar foto
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Nombre del local
          </label>
          <input
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Teléfono
          </label>
          <input
            value={storePhone}
            onChange={(e) => setStorePhone(e.target.value)}
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Dirección
          </label>
          <input
            value={storeAddress}
            onChange={(e) => setStoreAddress(e.target.value)}
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Instagram
          </label>
          <input
            value={instagramHandle}
            onChange={(e) => setInstagramHandle(e.target.value)}
            placeholder="@tulocal"
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            TikTok
          </label>
          <input
            value={tiktokHandle}
            onChange={(e) => setTiktokHandle(e.target.value)}
            placeholder="@tulocal"
            className="rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <p className="rounded-lg bg-neutral-50 px-4 py-3 text-sm text-neutral-500">
          El alias bancario y los medios de pago (Efectivo, Mercado Pago,
          Transferencia) se configuran en{" "}
          <Link
            href="/admin/configuracion/metodos-pago"
            className="font-medium text-brand-700 hover:underline"
          >
            Métodos de pago
          </Link>
          .
        </p>
        <p className="rounded-lg bg-neutral-50 px-4 py-3 text-sm text-neutral-500">
          Las personas que usan el panel y la comanda (gerentes y cocina) se
          administran en{" "}
          <Link
            href="/admin/configuracion/usuarios"
            className="font-medium text-brand-700 hover:underline"
          >
            Usuarios y roles
          </Link>
          .
        </p>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Costo de envío
          </label>
          <input
            type="number"
            step="1"
            value={deliveryFee}
            onChange={(e) => setDeliveryFee(Number(e.target.value))}
            className="w-40 rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            Tiempo de demora estimado (minutos)
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Envío a domicilio
              <input
                type="number"
                min={0}
                max={240}
                value={prepDelivery}
                onChange={(e) => setPrepDelivery(Number(e.target.value))}
                className="w-24 rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-500 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Retiro en el local
              <input
                type="number"
                min={0}
                max={240}
                value={prepPickup}
                onChange={(e) => setPrepPickup(Number(e.target.value))}
                className="w-24 rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-500 focus:outline-none"
              />
            </label>
          </div>
          <span className="text-xs text-neutral-400">
            Se muestra en el checkout y en el seguimiento. También editable desde la
            comanda.
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium text-neutral-700">
            La jornada del local empieza a las
          </label>
          <select
            value={dayCutoff}
            onChange={(e) => setDayCutoff(Number(e.target.value))}
            className="w-40 rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-500 focus:outline-none"
          >
            {Array.from({ length: 25 }, (_, i) => i * 30).map((m) => (
              <option key={m} value={m}>
                {String(Math.floor(m / 60)).padStart(2, "0")}:{m % 60 === 0 ? "00" : "30"}
                {m === 0 ? " (medianoche)" : ""}
              </option>
            ))}
          </select>
          <span className="text-xs text-neutral-400">
            Si atendés pasada la medianoche, elegí la hora a la que arranca tu día: un pedido de la 1:30
            cuenta para la jornada anterior. Define qué es &quot;hoy&quot; en la comanda y en el dashboard
            (pedidos y facturado de hoy, finalizados de la jornada). Los reportes por día siguen cortando
            a medianoche. Hora de Argentina.
          </span>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {success && (
          <p className="text-sm text-green-600">Configuración guardada.</p>
        )}

        <button
          type="submit"
          disabled={saving || !storeName.trim()}
          className="mt-2 w-fit rounded-lg bg-brand-600 px-4 py-3 font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? "Guardando..." : "Guardar cambios"}
        </button>
      </form>

      {tenantSlug && <QrInstalar tenantSlug={tenantSlug} storeName={storeName} />}
    </div>
  );
}
