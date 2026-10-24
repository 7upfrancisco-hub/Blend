import vm from "node:vm";
import { prisma } from "../src/lib/prisma";
import { GET, PATCH } from "../src/app/api/admin/settings/route";
import { storefrontThemeInitScript } from "../src/lib/theme-color";

// Tema (claro/oscuro) con el que arranca la carta de cada local. Crea un local temporal (zz-tema-),
// guarda por la ruta real del panel, renderiza el envoltorio de la carta y corre el script que llega
// al navegador contra un localStorage simulado. Se corre con:
//   npx tsx --env-file=.env scripts/verify-theme-mode.mts

const results: string[] = [];
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  results.push(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failed++;
}
const stamp = Date.now();

function req(tenantId: string, role: string, body?: unknown) {
  return new Request("http://x/api/admin/settings", {
    method: body === undefined ? "GET" : "PATCH",
    headers: { "x-tenant-id": tenantId, "x-user-role": role, "x-user-name": "zz", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// Corre el script de la carta como lo haría el navegador: devuelve el tema que queda en <html>.
function runScript(code: string, stored: string | null | "throw") {
  const dataset: Record<string, string> = {};
  const sandbox = {
    localStorage: {
      getItem: () => {
        if (stored === "throw") throw new Error("storage bloqueado");
        return stored;
      },
    },
    document: { documentElement: { dataset } },
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return dataset.storeTheme;
}

// Lo que hace StorefrontTheme: lee el tema del local en la base y arma el script con la función compartida.
async function scriptFor(tenantId: string): Promise<string> {
  const row = await prisma.settings.findUnique({ where: { tenantId }, select: { themeMode: true } });
  return storefrontThemeInitScript(row?.themeMode);
}

let tenantId = "";
try {
  const t = await prisma.tenant.create({
    data: { slug: `zz-tema-${stamp}`, name: "zz tema", settings: { create: { storeName: "Local de prueba" } } },
  });
  tenantId = t.id;

  // ===== 1. Valor por defecto y guardado ===================================================================================
  const row0 = await prisma.settings.findUnique({ where: { tenantId } });
  check("un local nuevo arranca en tema oscuro", row0?.themeMode === "dark", String(row0?.themeMode));
  const g0: any = await (await GET(req(tenantId, "MANAGER"))).json();
  check("el panel recibe themeMode en la configuración", g0.themeMode === "dark");

  const p1 = await PATCH(req(tenantId, "MANAGER", { themeMode: "light" }));
  const p1b: any = await p1.json();
  check("el gerente guarda el tema claro", p1.status === 200 && p1b.themeMode === "light", `status ${p1.status}`);
  const row1 = await prisma.settings.findUnique({ where: { tenantId } });
  check("queda guardado en la base", row1?.themeMode === "light");

  const bad = await PATCH(req(tenantId, "MANAGER", { themeMode: "rojo" }));
  check("un valor inválido se rechaza (400)", bad.status === 400, `status ${bad.status}`);
  const badEmpty = await PATCH(req(tenantId, "MANAGER", { themeMode: "" }));
  check("un valor vacío se rechaza (400)", badEmpty.status === 400, `status ${badEmpty.status}`);
  const kitchen = await PATCH(req(tenantId, "KITCHEN", { themeMode: "dark" }));
  check("la cocina no puede cambiarlo (403)", kitchen.status === 403, `status ${kitchen.status}`);
  const row2 = await prisma.settings.findUnique({ where: { tenantId } });
  check("los rechazos no tocaron el valor guardado", row2?.themeMode === "light");

  const other = await PATCH(req(tenantId, "MANAGER", { themeColor: "#112233" }));
  const row3 = await prisma.settings.findUnique({ where: { tenantId } });
  check("guardar otra cosa (el color) no pisa el tema", other.status === 200 && row3?.themeMode === "light" && row3?.themeColor === "#112233");

  // ===== 2. Script de la carta ==============================================================================================
  const lightCode = await scriptFor(tenantId);
  check("local en claro: el script trae 'light' como valor del local", lightCode.includes("'light'}") || lightCode.includes(":'light'"), lightCode.slice(-60));
  check("cliente nuevo (sin elección) ve el tema del local: claro", runScript(lightCode, null) === "light");
  check("cliente que eligió oscuro lo conserva aunque el local sea claro", runScript(lightCode, "dark") === "dark");
  check("cliente que eligió claro lo conserva", runScript(lightCode, "light") === "light");
  check("una elección guardada inválida se ignora y rige la del local", runScript(lightCode, "violeta") === "light");
  check("con el almacenamiento bloqueado rige la del local", runScript(lightCode, "throw") === "light");

  await prisma.settings.update({ where: { tenantId }, data: { themeMode: "dark" } });
  const darkCode = await scriptFor(tenantId);
  check("local en oscuro: cliente nuevo ve oscuro", runScript(darkCode, null) === "dark");
  check("local en oscuro: cliente que eligió claro lo conserva", runScript(darkCode, "light") === "light");

  // un valor corrupto en la base no puede meter código en el script
  await prisma.settings.update({ where: { tenantId }, data: { themeMode: "x';alert(1);'" } });
  const evilCode = await scriptFor(tenantId);
  check("un valor raro en la base cae al oscuro y no entra al script", !evilCode.includes("alert") && runScript(evilCode, null) === "dark");

  // local que no existe: no rompe y queda oscuro
  const ghostCode = await scriptFor("no-existe");
  check("un local sin configuración usa el oscuro de siempre", runScript(ghostCode, null) === "dark");
} finally {
  if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch((e) => console.log("no se pudo borrar el local temporal:", e.message));
  const left = await prisma.tenant.count({ where: { slug: { startsWith: "zz-tema-" } } });
  results.push(`${left === 0 ? "OK  " : "FAIL"} no quedan locales temporales (${left})`);
  if (left !== 0) failed++;
  await prisma.$disconnect();
}

console.log(results.join("\n"));
console.log(failed === 0 ? `\nTODO OK (${results.length} chequeos)` : `\n${failed} FALLARON`);
process.exit(failed === 0 ? 0 : 1);
