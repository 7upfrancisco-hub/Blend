import bcrypt from "bcryptjs";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { prisma } from "../src/lib/prisma";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { canAccess } from "../src/lib/permissions";

// Barrido completo de permisos: recorre TODAS las rutas de la API del panel (/api/admin/**) y TODAS
// las pantallas del panel (/admin/**, /comanda, /inicio) que existen en el código, y comprueba contra
// un `next dev` levantado que la cocina recibe 403 / "Acceso restringido" en todo lo que no tiene
// permitido expresamente. Si alguien agrega una ruta nueva, queda cubierta sola: tiene que dar 403 a
// la cocina salvo que se la habilite a propósito en src/lib/permissions.ts. Se corre con:
//   npx next dev -p 3100        (en otra terminal)
//   npx tsx --env-file=.env scripts/verify-roles-barrido.mts

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const ROOT = join(process.cwd(), "src", "app");
const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

// /ruta/[id]/otra → /ruta/zz-id/otra
const urlOf = (file: string, tail: RegExp) =>
  "/" + relative(ROOT, file).split(sep).join("/").replace(tail, "").replace(/\[\.\.\.?[^\]]+\]/g, "zz-x").replace(/\[[^\]]+\]/g, "zz-id");

const tenantIds: string[] = [];
try {
  const files = walk(ROOT);
  const apiRoutes = files
    .filter((f) => /[\\/]route\.ts$/.test(f))
    .map((f) => ({ url: urlOf(f, /\/?route\.ts$/), methods: [...readFileSync(f, "utf8").matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]) }))
    .filter((r) => r.url.startsWith("/api/admin/"));
  const pages = files
    .filter((f) => /[\\/]page\.tsx$/.test(f))
    .map((f) => urlOf(f, /\/?page\.tsx$/) || "/")
    .filter((u) => u === "/comanda" || u === "/inicio" || u === "/vista-previa-club" || u.startsWith("/admin"));

  const hash = await bcrypt.hash("zz-pass-1234", 10);
  const t = await prisma.tenant.create({ data: { slug: `zz-barrido-${stamp}`, name: "zz barrido", settings: { create: { storeName: "Local" } } } });
  tenantIds.push(t.id);
  const kitchen = await prisma.user.create({ data: { tenantId: t.id, username: `zzb-c-${stamp}`, name: "Cocina", passwordHash: hash, role: "KITCHEN" } });
  const manager = await prisma.user.create({ data: { tenantId: t.id, username: `zzb-g-${stamp}`, name: "Gerente", passwordHash: hash, role: "MANAGER" } });
  const tK = await createSessionToken({ sub: kitchen.username, tenantId: t.id });
  const tM = await createSessionToken({ sub: manager.username, tenantId: t.id });

  async function hit(token: string, method: string, path: string) {
    const res = await fetch(BASE + path, { method, headers: { cookie: `${SESSION_COOKIE}=${token}`, ...(method !== "GET" ? { "content-type": "application/json" } : {}) }, redirect: "manual", body: method === "GET" ? undefined : "{}" });
    await res.arrayBuffer().catch(() => null);
    return { status: res.status, location: res.headers.get("location") ?? "" };
  }

  // ----- API: cada ruta y cada método ------------------------------------------------------------------------------------
  let combos = 0;
  const leaks: string[] = [];
  const wrongAllowed: string[] = [];
  for (const r of apiRoutes) {
    for (const m of r.methods) {
      combos++;
      const allowed = canAccess("KITCHEN", m, r.url);
      const k = await hit(tK, m, r.url);
      if (!allowed && k.status !== 403) leaks.push(`${m} ${r.url} → ${k.status}`);
      // PATCH de configuración: la ruta misma rechaza (403) un cuerpo vacío o con campos que la cocina no puede tocar.
      const partial = m === "PATCH" && r.url === "/api/admin/settings";
      if (allowed && !partial && k.status === 403) wrongAllowed.push(`${m} ${r.url}`);
    }
  }
  check(`API: ${combos} combinaciones ruta+método recorridas (${apiRoutes.length} rutas)`, combos > 50);
  check("API: la cocina recibe 403 en TODO lo que no está habilitado expresamente", leaks.length === 0, leaks.join(" | "));
  check("API: lo que está habilitado a la cocina no devuelve 403", wrongAllowed.length === 0, wrongAllowed.join(" | "));

  // El gerente nunca recibe 403 por permisos (sí puede recibir 404/400 por los ids de relleno).
  const managerBlocked: string[] = [];
  for (const r of apiRoutes) {
    for (const m of r.methods) {
      if (m !== "GET") continue; // solo lecturas: no se muta nada con el gerente
      const g = await hit(tM, m, r.url);
      if (g.status === 403 || g.status === 401) managerBlocked.push(`${m} ${r.url} → ${g.status}`);
    }
  }
  check("API: el gerente no recibe 401/403 en ninguna lectura", managerBlocked.length === 0, managerBlocked.join(" | "));

  // ----- Pantallas --------------------------------------------------------------------------------------------------------------
  const pageLeaks: string[] = [];
  const pageWrong: string[] = [];
  for (const u of pages) {
    const allowed = canAccess("KITCHEN", "GET", u);
    const k = await hit(tK, "GET", u);
    const restricted = k.status === 307 && k.location.endsWith("/acceso-restringido");
    if (!allowed && !restricted) pageLeaks.push(`${u} → ${k.status} ${k.location}`);
    if (allowed && restricted) pageWrong.push(u);
  }
  check(`Pantallas: ${pages.length} recorridas`, pages.length > 15);
  check("Pantallas: la cocina recibe 'Acceso restringido' en todo lo que no tiene permitido", pageLeaks.length === 0, pageLeaks.join(" | "));
  check("Pantallas: las que tiene permitidas abren", pageWrong.length === 0, pageWrong.join(" | "));
  check("Pantallas habilitadas a la cocina (revisar que sean solo estas)", true, pages.filter((u) => canAccess("KITCHEN", "GET", u)).join(", "));
  check("API habilitada a la cocina (revisar que sea solo esto)", true, apiRoutes.flatMap((r) => r.methods.filter((m) => canAccess("KITCHEN", m, r.url)).map((m) => `${m} ${r.url}`)).join(", "));
} catch (err) {
  failed++;
  results.push(`FAIL excepción inesperada: ${(err as Error).message}`);
} finally {
  for (const id of tenantIds) await prisma.tenant.delete({ where: { id } }).catch((e) => console.log("no se pudo borrar", id, e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-barrido-" } } });
  results.push(`${left === 0 ? "OK  " : "FAIL"} limpieza: locales de prueba restantes = ${left}`);
  if (left !== 0) failed++;
  console.log(results.join("\n"));
  console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}
