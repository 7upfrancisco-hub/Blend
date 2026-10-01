import { NextResponse } from "next/server";
import { clientIp, memoryRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Proxy a Nominatim (geocoding gratis de OpenStreetMap) para el autocompletar
// de dirección del checkout y el buscador del mapa de zonas en el admin. Se
// hace desde el server (no directo desde el navegador) porque la política de
// uso de Nominatim pide un User-Agent identificando la app — algo que fetch
// del navegador no puede setear — y de paso evita pegarle a su API más rápido
// de lo que permite (max ~1 req/seg) sin importar cuántos clientes la usen.
const USER_AGENT = "Blend (sistema de pedidos, contacto: soporte@blend.app)";

// Respuestas recientes en memoria: la misma dirección (o el mismo prefijo) la
// tipean muchos clientes del mismo barrio, y así casi no se le pega a
// Nominatim — que bloquea a quien lo usa de más, y un bloqueo rompería el
// autocompletar de direcciones de TODOS los locales. Por instancia.
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; results: unknown }>();

// Por IP: una persona tipeando genera unas pocas consultas por dirección, así
// que 30 por minuto sobra para un uso normal.
const PER_IP_PER_MINUTE = 30;

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim();
  if (!q || q.length < 3) {
    return NextResponse.json([]);
  }

  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.results);
  }

  // El límite va después del caché: consultar algo ya guardado no cuenta.
  if (!memoryRateLimit(`geocode:${clientIp(request)}`, PER_IP_PER_MINUTE, 60_000)) {
    return NextResponse.json(
      { error: "Demasiadas búsquedas seguidas. Esperá un momento." },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", q);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "0");
  url.searchParams.set("limit", "5");
  // Sin esto Nominatim tira resultados de cualquier país; nuestros locales
  // son todos de Argentina.
  url.searchParams.set("countrycodes", "ar");

  let res: Response;
  try {
    res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  } catch {
    return NextResponse.json(
      { error: "No se pudo buscar la dirección." },
      { status: 502 }
    );
  }
  if (!res.ok) {
    return NextResponse.json(
      { error: "No se pudo buscar la dirección." },
      { status: 502 }
    );
  }

  const raw = (await res.json()) as Array<{
    display_name: string;
    lat: string;
    lon: string;
  }>;
  const results = raw.map((r) => ({
    address: r.display_name,
    lat: Number(r.lat),
    lng: Number(r.lon),
  }));
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), results });
  return NextResponse.json(results);
}
