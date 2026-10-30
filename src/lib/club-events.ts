import { prisma } from "@/lib/prisma";
import { CLUB_EVENT_SECTIONS, CLUB_EVENT_TYPES, type ClubEventType } from "@/lib/club-shared";

// Uso del Club: qué se toca y cuántas veces, para que el local vea qué le interesa a sus clientes. Solo server.
//
// Sin datos personales: cada renglón es (local, tipo, a qué se refiere, cuándo). No se guarda el cliente, el
// teléfono, el email ni la IP. Y nunca tumba al Club: si la tabla todavía no existe o la base falla, registrar un
// evento no hace nada y leer las cifras devuelve "no disponible".

const PRODUCT_TARGET_RE = /^[A-Za-z0-9_-]{8,60}$/;

// Valida lo que manda el navegador. null = no es un evento válido.
export function parseClubEvent(body: unknown): { type: ClubEventType; target: string } | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.type !== "string" || !CLUB_EVENT_TYPES.includes(b.type as ClubEventType)) return null;
  const type = b.type as ClubEventType;
  const target = typeof b.target === "string" ? b.target : "";
  if (type === "section_open") return CLUB_EVENT_SECTIONS.includes(target) ? { type, target } : null;
  if (type === "product_click") return PRODUCT_TARGET_RE.test(target) ? { type, target } : null;
  return { type, target: "" };
}

export async function recordClubEvent(tenantId: string, type: ClubEventType, target: string): Promise<boolean> {
  try {
    await prisma.clubEvent.create({ data: { tenantId, type, target } });
    return true;
  } catch (err) {
    console.error("club: no se pudo registrar el evento:", err);
    return false;
  }
}

export interface ClubStatsDTO {
  // false = todavía no se puede medir (falta actualizar la base) o la consulta falló.
  available: boolean;
  days: number;
  // Veces que se abrió cada sección.
  sections: Record<string, number>;
  rewardsVisits: number;
  orderStarts: number;
  rewardUses: number;
  // Los favoritos más tocados.
  topProducts: { id: string; name: string; count: number }[];
}

const EMPTY = (days: number): ClubStatsDTO => ({ available: false, days, sections: {}, rewardsVisits: 0, orderStarts: 0, rewardUses: 0, topProducts: [] });

export async function getClubStats(tenantId: string, days = 30): Promise<ClubStatsDTO> {
  try {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await prisma.clubEvent.groupBy({
      by: ["type", "target"],
      where: { tenantId, createdAt: { gte: since } },
      _count: { _all: true },
    });
    const stats: ClubStatsDTO = { ...EMPTY(days), available: true };
    const products: { id: string; count: number }[] = [];
    for (const r of rows) {
      const n = r._count._all;
      if (r.type === "section_open") stats.sections[r.target] = (stats.sections[r.target] ?? 0) + n;
      else if (r.type === "rewards_visit") stats.rewardsVisits += n;
      else if (r.type === "order_start") stats.orderStarts += n;
      else if (r.type === "reward_use") stats.rewardUses += n;
      else if (r.type === "product_click") products.push({ id: r.target, count: n });
    }
    products.sort((a, b) => b.count - a.count);
    const top = products.slice(0, 5);
    const named = top.length
      ? await prisma.product.findMany({ where: { tenantId, id: { in: top.map((p) => p.id) } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(named.map((p) => [p.id, p.name]));
    stats.topProducts = top.map((p) => ({ id: p.id, name: nameOf.get(p.id) ?? "Producto eliminado", count: p.count }));
    return stats;
  } catch (err) {
    console.error("club: no se pudieron leer las estadísticas:", err);
    return EMPTY(days);
  }
}
