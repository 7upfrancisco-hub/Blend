"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
  );
}

// QR del local: lleva a /<slug>/instalar, la página que ofrece instalar el
// acceso directo en el celular del cliente. Se genera en el navegador (no hay
// nada que guardar en la base) con la URL del sitio desde el que se abre el panel.
export default function QrInstalar({
  tenantSlug,
  storeName,
}: {
  tenantSlug: string;
  storeName: string;
}) {
  const [url, setUrl] = useState("");
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const target = `${window.location.origin}/${tenantSlug}/instalar`;
    setUrl(target);
    // 1024 px de ancho: nítido al imprimir en un cartel; en pantalla se achica por CSS.
    QRCode.toDataURL(target, { width: 1024, margin: 2, errorCorrectionLevel: "M" })
      .then(setPng)
      .catch(() => setError(true));
  }, [tenantSlug]);

  function download() {
    if (!png) return;
    const a = document.createElement("a");
    a.href = png;
    a.download = `qr-${tenantSlug}.png`;
    a.click();
  }

  function print() {
    if (!png) return;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>QR ${escapeHtml(storeName)}</title>` +
        `<style>body{font-family:system-ui,sans-serif;text-align:center;margin:0;padding:48px}` +
        `h1{font-size:34px;margin:0 0 8px}p{font-size:20px;color:#444;margin:0 0 24px}` +
        `img{width:420px;height:420px}</style></head><body>` +
        `<h1>${escapeHtml(storeName)}</h1><p>Escaneá y guardá nuestro acceso directo para pedir online</p>` +
        `<img src="${png}" alt="">` +
        `</body></html>`
    );
    w.document.close();
    w.onload = () => w.print();
  }

  return (
    <section className="mt-6 flex max-w-xl flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
      <div>
        <h3 className="text-lg font-bold text-navy-900">QR de acceso directo</h3>
        <p className="mt-1 text-sm text-neutral-600">
          Tus clientes lo escanean con la cámara y se abre una página para guardar{" "}
          <b>{storeName}</b> en la pantalla de inicio del celular. Imprimilo y pegalo en el
          local, en las bolsas o en los envases.
        </p>
      </div>

      {error ? (
        <p className="text-sm text-red-600">No se pudo generar el QR.</p>
      ) : png ? (
        <div className="flex flex-wrap items-center gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={png}
            alt={`QR de ${storeName}`}
            width={192}
            height={192}
            className="h-48 w-48 rounded-lg border border-neutral-200"
          />
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={download}
              className="w-fit rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
            >
              Descargar PNG
            </button>
            <button
              type="button"
              onClick={print}
              className="w-fit rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50"
            >
              Imprimir cartel
            </button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-neutral-500">Generando QR…</p>
      )}

      {url && <p className="break-all text-xs text-neutral-400">{url}</p>}
    </section>
  );
}
