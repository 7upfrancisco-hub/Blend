"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

type Platform = "ios" | "android" | "desktop";

// Una página web NO puede instalar nada sola: el navegador exige que la persona
// toque un botón (Android/Chrome) o use el menú Compartir (iPhone). Esta página
// existe para que ese único toque sea obvio: el QR del local la abre, y acá el
// cliente instala el acceso directo con un botón (o con 2 pasos en iPhone).
export default function InstalarClient({
  tenantSlug,
  storeName,
  iconUrl,
}: {
  tenantSlug: string;
  storeName: string;
  iconUrl: string;
}) {
  const router = useRouter();
  const menuHref = `/${tenantSlug}/menu`;
  const [platform, setPlatform] = useState<Platform>("desktop");
  const [inAppBrowser, setInAppBrowser] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<Event | null>(null);
  const [installed, setInstalled] = useState(false);
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    // Ya abierta como app instalada: no tiene sentido mostrar el instructivo.
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    if (standalone) {
      router.replace(menuHref);
      return;
    }

    const ua = window.navigator.userAgent;
    const isIos =
      /iphone|ipad|ipod/i.test(ua) ||
      // iPadOS 13+ se presenta como Mac
      (/macintosh/i.test(ua) && window.navigator.maxTouchPoints > 1);
    setPlatform(isIos ? "ios" : /android/i.test(ua) ? "android" : "desktop");
    // Navegadores embebidos (Instagram, Facebook, WhatsApp, TikTok...): no
    // pueden instalar; hay que abrir el link en Chrome/Safari.
    setInAppBrowser(/FBAN|FBAV|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|Snapchat|Twitter/i.test(ua));

    function onBeforeInstallPrompt(e: Event) {
      e.preventDefault();
      setDeferredPrompt(e);
    }
    function onInstalled() {
      setInstalled(true);
      setDeferredPrompt(null);
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onInstalled);
    // Si Chrome no ofreció el diálogo (ya instalada, o navegador que no lo
    // soporta), después de unos segundos se muestran los pasos manuales.
    const t = setTimeout(() => setWaited(true), 2500);
    return () => {
      clearTimeout(t);
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [router, menuHref]);

  async function handleInstall() {
    if (!deferredPrompt) return;
    // TS no tipa BeforeInstallPromptEvent (no es un evento DOM estándar).
    const evt = deferredPrompt as unknown as {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
    };
    await evt.prompt();
    const choice = await evt.userChoice.catch(() => null);
    if (choice?.outcome === "accepted") setInstalled(true);
    setDeferredPrompt(null);
  }

  return (
    <div className="storefront min-h-screen">
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 px-6 py-12 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={iconUrl}
          alt=""
          width={96}
          height={96}
          className="h-24 w-24 rounded-2xl border border-line object-cover shadow-sm"
        />
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            Pedidos online
          </p>
          <h1 className="mt-1 text-2xl font-bold text-accent">{storeName}</h1>
        </div>

        {installed ? (
          <div className="flex w-full flex-col gap-3">
            <p className="rounded-xl bg-surface-2 p-4 text-sm text-fg">
              ¡Listo! Buscá el ícono de <b>{storeName}</b> en la pantalla de inicio de tu
              celular.
            </p>
          </div>
        ) : inAppBrowser ? (
          <p className="rounded-xl bg-surface-2 p-4 text-sm text-fg">
            Estás en el navegador de otra app y desde acá no se puede instalar. Tocá los
            tres puntitos <span aria-hidden>⋯</span> y elegí{" "}
            <b>&quot;Abrir en el navegador&quot;</b> (Chrome o Safari), y volvé a esta
            página.
          </p>
        ) : deferredPrompt ? (
          <div className="flex w-full flex-col gap-2">
            <p className="text-sm text-muted">
              Guardá el acceso directo en tu celular y pedí con un toque, sin buscar en el
              navegador.
            </p>
            <button
              type="button"
              onClick={handleInstall}
              className="rounded-xl bg-accent-solid px-4 py-3 text-base font-semibold text-on-accent hover:bg-accent-solid-hover"
            >
              Instalar acceso directo
            </button>
          </div>
        ) : platform === "ios" ? (
          <ol className="flex w-full flex-col gap-2 text-left text-sm text-fg">
            <li className="rounded-xl bg-surface-2 p-3">
              1. Tocá el ícono <b>Compartir</b> <span aria-hidden>⬆️</span> de Safari (abajo
              o arriba, según tu iPhone).
            </li>
            <li className="rounded-xl bg-surface-2 p-3">
              2. Elegí <b>&quot;Agregar a pantalla de inicio&quot;</b> y confirmá.
            </li>
          </ol>
        ) : waited ? (
          <p className="rounded-xl bg-surface-2 p-4 text-left text-sm text-fg">
            {platform === "android"
              ? "Abrí el menú del navegador (⋮) y elegí \"Instalar app\" o \"Agregar a la pantalla principal\"."
              : "En el navegador, buscá la opción \"Instalar\" (ícono en la barra de direcciones) o \"Agregar a la pantalla de inicio\" en el menú."}
          </p>
        ) : (
          <p className="text-sm text-muted">Preparando la instalación…</p>
        )}

        <Link
          href={menuHref}
          className="text-sm font-medium text-accent underline underline-offset-4"
        >
          {installed ? "Ver el menú" : "Prefiero seguir sin instalar → ver el menú"}
        </Link>
      </main>
    </div>
  );
}
