import { promises as fs } from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import { isBlobConfigured } from "@/lib/blob";
import { clubGate } from "@/lib/club";
import { CLUB_VIDEO } from "@/lib/club-shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Subida de los videos de fondo del Club (banner y cierre). Solo el gerente, y solo con la integración del Club
// activa. Un video no entra por la subida de fotos (`/api/admin/upload`): pesa más que el límite de una función de
// Vercel. Con Vercel Blob el navegador sube el archivo DIRECTO al almacenamiento, y esta ruta solo le entrega un
// permiso acotado: una ruta propia del local (`club/<local>/…`), solo .mp4 o .webm y con tope de peso. Sin Blob
// (desarrollo en la propia PC) se usa un camino chico que guarda el archivo en `public/uploads/`.

const prefixOf = (tenantId: string) => `club/${tenantId}/`;

// Le dice al panel qué camino usar y los límites, y la carpeta propia del local.
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;
  return NextResponse.json({
    direct: isBlobConfigured(),
    prefix: prefixOf(tenantId),
    maxBytes: CLUB_VIDEO.maxBytes,
    maxSeconds: CLUB_VIDEO.maxSeconds,
  });
}

export async function POST(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const tenantId = requireTenantId(request);
  const gate = await clubGate(tenantId);
  if (gate) return gate;

  const contentType = request.headers.get("content-type") ?? "";

  // Subida directa a Vercel Blob: acá solo se emite el permiso.
  if (contentType.includes("application/json")) {
    if (!isBlobConfigured()) {
      return NextResponse.json({ error: "La subida de videos necesita el almacenamiento de archivos activo." }, { status: 400 });
    }
    const body = (await request.json().catch(() => null)) as HandleUploadBody | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
    }
    try {
      const result = await handleUpload({
        body,
        request,
        onBeforeGenerateToken: async (pathname) => {
          if (!pathname.startsWith(prefixOf(tenantId)) || pathname.includes("..")) {
            throw new Error("Ruta de subida no permitida.");
          }
          if (!/\.(mp4|webm)$/i.test(pathname)) {
            throw new Error("Solo se aceptan videos .mp4 o .webm.");
          }
          return {
            allowedContentTypes: [...CLUB_VIDEO.types],
            maximumSizeInBytes: CLUB_VIDEO.maxBytes,
            addRandomSuffix: true,
          };
        },
      });
      return NextResponse.json(result);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }
  }

  // Sin Blob (desarrollo local): se guarda en public/uploads. En producción siempre hay Blob.
  if (isBlobConfigured()) {
    return NextResponse.json({ error: "Usá la subida directa." }, { status: 400 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Se esperaba multipart/form-data." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) {
    return NextResponse.json({ error: "No se recibió ningún archivo." }, { status: 400 });
  }
  if (!CLUB_VIDEO.types.includes(file.type)) {
    return NextResponse.json({ error: "Solo se aceptan videos .mp4 o .webm." }, { status: 400 });
  }
  if (file.size > CLUB_VIDEO.maxBytes) {
    return NextResponse.json({ error: `El video supera el máximo de ${Math.round(CLUB_VIDEO.maxBytes / 1024 / 1024)} MB.` }, { status: 400 });
  }
  const ext = file.type === "video/webm" ? "webm" : "mp4";
  const dir = path.join(process.cwd(), "public", "uploads");
  await fs.mkdir(dir, { recursive: true });
  const name = `club-video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await fs.writeFile(path.join(dir, name), Buffer.from(await file.arrayBuffer()));
  return NextResponse.json({ url: `/uploads/${name}` }, { status: 201 });
}
