import type { Prisma } from "@prisma/client";
import { periodOf } from "@/lib/billing";

// Número de pedido POR LOCAL y POR MES. Server-only; se llama dentro de la
// transacción que crea el pedido.
//
// La cuenta arranca en 1 el día 1 de cada mes (hora de Argentina, el mismo corte
// que la facturación y las métricas: `periodOf`). Por eso el número solo no
// identifica un pedido — el identificador único es el id; lo único es la terna
// (local, mes, número).
//
// Un solo UPDATE atómico sobre la fila del local: dos pedidos que entran a la vez
// se turnan (el segundo espera el lock de esa fila) y nunca repiten número. Toma
// el mayor entre el contador y el máximo que ya existe en ese mes, así si el
// contador quedara atrasado (pedidos creados por otro camino) igual no choca con
// la restricción única. Si el pedido no se llega a crear, la transacción se
// deshace y el número no se consume.
export async function nextOrderNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  now: Date = new Date()
): Promise<{ number: number; period: string }> {
  const period = periodOf(now);
  const rows = await tx.$queryRaw<{ n: number }[]>`
    UPDATE "Tenant" AS t
    SET "lastOrderNumber" = CASE
          WHEN t."lastOrderPeriod" = ${period}
            THEN GREATEST(t."lastOrderNumber", m.mx) + 1
          ELSE m.mx + 1
        END,
        "lastOrderPeriod" = ${period}
    FROM (
      SELECT COALESCE(MAX("number"), 0) AS mx
      FROM "Order"
      WHERE "tenantId" = ${tenantId} AND "numberPeriod" = ${period}
    ) AS m
    WHERE t."id" = ${tenantId}
    RETURNING t."lastOrderNumber" AS n`;
  if (!rows[0]) throw new Error("No se encontró el local al numerar el pedido.");
  return { number: rows[0].n, period };
}
