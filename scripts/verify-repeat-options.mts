import { prisma } from "../src/lib/prisma";
import { resolveItems } from "../src/lib/orders";
import { modifierGroupError } from "../src/lib/modifier-rules";

// Grupos de adicionales que permiten repetir una opción (promo "2 sándwiches iguales").
// Crea un local temporal (zz-repeat-), lo prueba y lo borra:
//   npx tsx --env-file=.env scripts/verify-repeat-options.mts

let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
}
const stamp = Date.now();
let tenantId: string | null = null;
try {
  const t = await prisma.tenant.create({ data: { slug: `zz-repeat-${stamp}`, name: "zz repeat", settings: { create: { storeName: "zz" } } } });
  tenantId = t.id;
  const cat = await prisma.category.create({ data: { tenantId, name: "Promos" } });
  const mk = (name: string, allowRepeat: boolean) =>
    prisma.modifierGroup.create({
      data: { tenantId: tenantId!, name, type: "MULTIPLE", min: 2, max: 2, allowRepeat, options: { create: [{ title: "Bee Melt", price: 0 }, { title: "Golden", price: 500 }, { title: "Speciale", price: 0 }] } },
      include: { options: true },
    });
  const rep = await mk("Combo repetible", true);
  const norep = await mk("Combo normal", false);
  const prod = (name: string, gid: string) =>
    prisma.product.create({ data: { tenantId: tenantId!, name, price: 1000, categoryId: cat.id, modifierGroups: { create: [{ groupId: gid, order: 0 }] } } });
  const pRep = await prod("Promo rep", rep.id);
  const pNo = await prod("Promo no", norep.id);
  const [bee, golden] = rep.options;
  const [bee2] = norep.options;

  const go = (productId: string, optionIds: string[]) => resolveItems([{ productId, quantity: 1, optionIds }], "DELIVERY", tenantId!);

  const same = await go(pRep.id, [bee.id, bee.id]);
  check("repetible: 2 iguales se aceptan", same.ok, JSON.stringify(same.ok ? "" : same));
  check("repetible: quedan 2 opciones guardadas", same.ok && same.create[0].options?.create.length === 2);
  const mixed = await go(pRep.id, [golden.id, golden.id]);
  check("repetible: se cobra el adicional las 2 veces", mixed.ok && mixed.itemsTotal === 2000, mixed.ok ? `total=${mixed.itemsTotal}` : "");
  check("repetible: 1 sola no alcanza (mínimo 2)", !(await go(pRep.id, [bee.id])).ok);
  check("repetible: 3 pasan el máximo", !(await go(pRep.id, [bee.id, bee.id, golden.id])).ok);
  check("repetible: distintas siguen valiendo", (await go(pRep.id, [bee.id, golden.id])).ok);

  const dup = await go(pNo.id, [bee2.id, bee2.id]);
  check("no repetible: 2 iguales se rechazan", !dup.ok, dup.ok ? "" : dup.error);
  check("no repetible: distintas valen", (await go(pNo.id, [bee2.id, norep.options[1].id])).ok);

  check("regla: min 2 con 1 opción y repetir = OK", modifierGroupError({ min: 2, max: 2, active: true, activeOptions: 1, allowRepeat: true }) === null);
  check("regla: min 2 con 1 opción sin repetir = error", modifierGroupError({ min: 2, max: 2, active: true, activeOptions: 1, allowRepeat: false }) !== null);
  check("regla: repetir sin opciones activas y min>0 = error", modifierGroupError({ min: 1, max: 2, active: true, activeOptions: 0, allowRepeat: true }) !== null);
} finally {
  if (tenantId) await prisma.tenant.delete({ where: { id: tenantId } }).catch((e) => console.log("no se pudo borrar", e.message));
  await prisma.$disconnect();
}
console.log(failed ? `${failed} FALLARON` : "TODO OK");
process.exit(failed ? 1 : 0);
