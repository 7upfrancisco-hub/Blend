"use client";

// Piezas compartidas para los adjuntos del chat (lado local y lado super-admin).

export interface MessageFileInfo {
  name: string;
  type: string;
  size: number;
}

export const FILE_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp,image/gif";
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Valida en el navegador antes de subir (el servidor vuelve a validar).
export function checkFile(file: File): string | null {
  if (file.size > MAX_FILE_BYTES) {
    return `El archivo supera el máximo de ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
  }
  if (!FILE_ACCEPT.split(",").includes(file.type)) {
    return "Solo se pueden enviar PDF o imágenes (PNG, JPG, WEBP, GIF).";
  }
  return null;
}

// Cuerpo del request: JSON si es solo texto, multipart si lleva archivo.
export function messageRequestInit(text: string, file: File | null): RequestInit {
  if (!file) return { method: "POST", body: JSON.stringify({ body: text }) };
  const form = new FormData();
  form.set("body", text);
  form.set("file", file);
  // Sin Content-Type: el navegador lo arma con el boundary del multipart.
  return { method: "POST", headers: {}, body: form };
}

// Adjunto dentro de una burbuja: las imágenes se ven en miniatura, el PDF como
// un renglón con nombre y tamaño. `filesBase` es la ruta que sirve el archivo
// (cambia entre el panel del local y el del super-admin).
export function MessageFileView({
  messageId,
  file,
  filesBase,
  onDark,
}: {
  messageId: string;
  file: MessageFileInfo;
  filesBase: string;
  onDark: boolean;
}) {
  const url = `${filesBase}/${messageId}`;
  if (file.type.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={file.name}
          loading="lazy"
          className="max-h-48 max-w-full rounded-lg"
        />
      </a>
    );
  }
  return (
    <a
      href={`${url}?download=1`}
      className={
        "mt-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium underline-offset-2 hover:underline " +
        (onDark ? "bg-white/15 text-white" : "bg-white text-neutral-800 ring-1 ring-neutral-200")
      }
    >
      <span aria-hidden="true">📄</span>
      <span className="min-w-0 flex-1 truncate">{file.name}</span>
      <span className="shrink-0 opacity-70">{formatSize(file.size)}</span>
    </a>
  );
}
