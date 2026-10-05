import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Mensajería entre Blend y los locales (avisos + chat del asistente). Server-only.

export const MESSAGE_MAX_LENGTH = 1000;
// Vercel corta los requests de más de 4,5 MB, así que el tope va por debajo.
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

// Avisos que le corresponden a un local: los dirigidos a él y los generales
// (tenantId null), pero solo los posteriores al alta del local — un local nuevo
// no tiene que ver (ni contar como "sin leer") avisos de antes de que existiera.
export async function announcementsWhere(
  tenantId: string
): Promise<Prisma.AnnouncementWhereInput | null> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { createdAt: true },
  });
  if (!tenant) return null;
  return {
    createdAt: { gte: tenant.createdAt },
    OR: [{ tenantId }, { tenantId: null }],
  };
}

// --- Mensajes del chat ------------------------------------------------------

export interface MessageFileDTO {
  name: string;
  type: string;
  size: number;
}

export interface MessageDTO {
  id: string;
  fromBlend: boolean;
  body: string;
  createdAt: string;
  file: MessageFileDTO | null;
}

export const messageSelect = {
  id: true,
  fromBlend: true,
  body: true,
  createdAt: true,
  fileName: true,
  fileType: true,
  fileSize: true,
} satisfies Prisma.SupportMessageSelect;

export function toMessageDTO(
  m: Prisma.SupportMessageGetPayload<{ select: typeof messageSelect }>
): MessageDTO {
  return {
    id: m.id,
    fromBlend: m.fromBlend,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    file:
      m.fileName && m.fileType && m.fileSize != null
        ? { name: m.fileName, type: m.fileType, size: m.fileSize }
        : null,
  };
}

// Solo PDF e imágenes comunes. Nada de SVG ni HTML: se sirven desde nuestro
// propio dominio y podrían ejecutar código.
const ALLOWED_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

// El tipo se decide mirando el contenido, no lo que declare el navegador.
function sniffType(buf: Buffer): string | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") {
    return "application/pdf";
  }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString("latin1"))) {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function cleanFileName(name: string): string {
  const base = name.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f"]/g, "").trim();
  return (base || "archivo").slice(0, 120);
}

export interface ParsedMessage {
  body: string;
  file: { name: string; type: string; size: number; data: Buffer } | null;
}

export type ParseResult =
  | { ok: true; message: ParsedMessage }
  | { ok: false; status: number; error: string };

const fail = (error: string, status = 400): ParseResult => ({ ok: false, status, error });

// Acepta JSON ({ body }) o multipart (campos `body` y `file`). Hace falta texto
// o archivo; el archivo se valida por contenido y tamaño.
export async function parseMessageRequest(request: Request): Promise<ParseResult> {
  let rawBody = "";
  let rawFile: Blob | null = null;

  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return fail("No se pudo leer el archivo.");
    }
    const b = form.get("body");
    rawBody = typeof b === "string" ? b : "";
    const f = form.get("file");
    if (f instanceof Blob && f.size > 0) rawFile = f;
  } else {
    const json = (await request.json().catch(() => null)) as { body?: unknown } | null;
    rawBody = typeof json?.body === "string" ? json.body : "";
  }

  const body = rawBody.trim();
  if (body.length > MESSAGE_MAX_LENGTH) {
    return fail(`Máximo ${MESSAGE_MAX_LENGTH} caracteres.`);
  }

  let file: ParsedMessage["file"] = null;
  if (rawFile) {
    if (rawFile.size > MAX_FILE_BYTES) {
      return fail(`El archivo supera el máximo de ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    }
    const data = Buffer.from(await rawFile.arrayBuffer());
    const type = sniffType(data);
    if (!type || !(ALLOWED_TYPES as readonly string[]).includes(type)) {
      return fail("Solo se pueden enviar PDF o imágenes (PNG, JPG, WEBP, GIF).");
    }
    const name = rawFile instanceof File ? rawFile.name : "archivo";
    file = { name: cleanFileName(name), type, size: data.length, data };
  }

  if (!body && !file) return fail("Escribí un mensaje o adjuntá un archivo.");
  return { ok: true, message: { body, file } };
}

export async function createSupportMessage(
  tenantId: string,
  fromBlend: boolean,
  msg: ParsedMessage
): Promise<MessageDTO> {
  const created = await prisma.supportMessage.create({
    data: {
      tenantId,
      fromBlend,
      body: msg.body,
      ...(msg.file
        ? {
            fileName: msg.file.name,
            fileType: msg.file.type,
            fileSize: msg.file.size,
            file: { create: { data: msg.file.data } },
          }
        : {}),
    },
    select: messageSelect,
  });
  return toMessageDTO(created);
}

// Descarga de un adjunto. `tenantId` = el local dueño (sesión de local); sin él,
// es el super-admin y puede abrir el de cualquier local.
export async function serveMessageFile(
  messageId: string,
  tenantId: string | null,
  asDownload: boolean
): Promise<NextResponse> {
  const msg = await prisma.supportMessage.findFirst({
    where: { id: messageId, ...(tenantId ? { tenantId } : {}) },
    select: { fileName: true, fileType: true, file: { select: { data: true } } },
  });
  if (!msg?.file || !msg.fileType || !msg.fileName) {
    return NextResponse.json({ error: "El archivo no existe." }, { status: 404 });
  }
  const encoded = encodeURIComponent(msg.fileName);
  return new NextResponse(new Uint8Array(msg.file.data), {
    headers: {
      "Content-Type": msg.fileType,
      "Content-Disposition": `${asDownload ? "attachment" : "inline"}; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
