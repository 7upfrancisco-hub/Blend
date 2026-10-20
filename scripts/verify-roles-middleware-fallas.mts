import { NextRequest } from "next/server";
import { createSessionToken, SESSION_COOKIE } from "../src/lib/auth";
import { middleware } from "../src/middleware";

// Roles y permisos: prueba el middleware REAL cuando la consulta interna de estado falla o se cuelga
// (sin servidor ni base, con la consulta simulada): sigue con el último estado conocido, no asume
// gerente, no reintenta en cada pedido y corta por timeout. Se corre con:
//   npx tsx --env-file=.env scripts/verify-roles-middleware-fallas.mts
let mode: "ok-manager" | "ok-kitchen" | "fail" | "hang" = "ok-manager";
let calls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  if (!url.includes("/api/internal/tenant-active")) return realFetch(input, init);
  calls++;
  if (mode === "fail") throw new Error("red caída");
  if (mode === "hang") return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("timeout"))));
  const role = mode === "ok-manager" ? "MANAGER" : "KITCHEN";
  return new Response(JSON.stringify({ active: true, user: { active: true, role } }), { status: 200 });
}) as any;

setInterval(() => {}, 1000); // AbortSignal.timeout no mantiene vivo el proceso de Node
let now = Date.now();
const realNow = Date.now;
Date.now = () => now;

const results: string[] = [];
let failed = 0;
const check = (n: string, ok: boolean, e = "") => { results.push(`${ok ? "OK  " : "FAIL"} ${n}${e ? " — " + e : ""}`); if (!ok) failed++; };

async function req(user: string, path: string, method = "GET") {
  const token = await createSessionToken({ sub: user, tenantId: "t1" });
  const r = new NextRequest(`http://localhost:3100${path}`, { method, headers: { cookie: `${SESSION_COOKIE}=${token}` } });
  const res = await middleware(r);
  return res.status;
}
const MONEY = "/api/admin/metrics/history";
const COMANDA = "/api/orders";

// 1. Estado conocido, después la consulta se cae: se sigue con el último estado conocido.
mode = "ok-manager";
check("gerente con consulta sana: ve lo del gerente", (await req("u-m", MONEY)) === 200);
now += 31_000; // vence la caché
mode = "fail";
check("consulta caída pero había un estado: el gerente SIGUE siendo gerente (último estado conocido)", (await req("u-m", MONEY)) === 200);

// 2. Sin estado previo y la consulta caída: rol más restringido, pero la comanda sigue andando.
check("consulta caída SIN estado previo: no se asume gerente (403 en lo del gerente)", (await req("u-nuevo", MONEY)) === 403);
check("…pero la comanda sigue funcionando", (await req("u-nuevo", COMANDA)) === 200);

// 3. Con la consulta caída no se la vuelve a intentar en cada pedido (se guarda 5 s).
const before = calls;
for (let i = 0; i < 5; i++) await req("u-nuevo", COMANDA);
check("con la consulta caída no se reintenta en cada pedido", calls === before, `${calls - before} intentos extra`);
now += 6_000;
mode = "ok-kitchen";
await req("u-nuevo", COMANDA);
check("a los 5 s se reintenta y se recupera el estado real", calls === before + 1 && (await req("u-nuevo", MONEY)) === 403);

// 4. Consulta colgada: el timeout la corta y no cuelga el pedido.
mode = "hang";
now += 31_000;
const t0 = realNow();
const st = await req("u-m", MONEY);
const took = realNow() - t0;
check("consulta colgada: se corta por timeout (no cuelga el pedido) y sigue con el último estado", took > 7_000 && took < 10_000 && st === 200, `${took} ms, status ${st}`);

console.log(results.join("\n"));
console.log(failed === 0 ? "\nTODO OK" : `\n${failed} FALLAS`);
process.exit(failed === 0 ? 0 : 1);
