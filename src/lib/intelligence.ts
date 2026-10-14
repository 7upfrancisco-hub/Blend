import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { BILLABLE_STATUSES } from "@/lib/billing";
import { isIntegrationActive } from "@/lib/integrations";
import { buildIntelligence, type EngineInput } from "@/lib/intelligence-engine";
import type { IntelligenceDTO } from "@/lib/intelligence-shared";

// Blend Intelligence V1 (integración paga "intelligence"). Solo server.
//
// Lee los datos que Blend ya tiene (pedidos, recetas, stock, costos) y los pasa al
// motor de reglas (`intelligence-engine.ts`). Solo lee: no escribe nada ni cambia
// precios ni compra por su cuenta.

export const INTELLIGENCE_KEY = "intelligence" as const;

const DAY_MS = 24 * 60 * 60 * 1000;
// Pedidos: dos períodos de 28 días para comparar; movimientos: un período; costos:
// lo bastante atrás para tener la compra anterior de insumos que se compran poco.
const ORDERS_DAYS = 56;
const MOVEMENTS_DAYS = 28;
const ENTRIES_DAYS = 180;

export async function isIntelligenceEnabled(tenantId: string): Promise<boolean> {
  return isIntegrationActive(tenantId, INTELLIGENCE_KEY);
}

// 409 y no 403: el cliente de la API trata cualquier 403 como "local desactivado"
// y manda al login.
export async function intelligenceGate(tenantId: string): Promise<NextResponse | null> {
  if (await isIntelligenceEnabled(tenantId)) return null;
  return NextResponse.json(
    { error: "La integración de Blend Intelligence no está activa en este local." },
    { status: 409 }
  );
}

export async function computeIntelligence(
  tenantId: string,
  now: Date = new Date()
): Promise<IntelligenceDTO> {
  const accepted = { in: BILLABLE_STATUSES };

  const [settings, first, orders] = await Promise.all([
    prisma.settings.findUnique({
      where: { tenantId },
      select: { stockEnabled: true, stockStartedAt: true },
    }),
    prisma.order.findFirst({
      where: { tenantId, status: accepted },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.order.findMany({
      where: {
        tenantId,
        status: accepted,
        createdAt: { gte: new Date(now.getTime() - ORDERS_DAYS * DAY_MS) },
      },
      select: {
        createdAt: true,
        orderType: true,
        total: true,
        items: {
          select: {
            productId: true,
            productName: true,
            quantity: true,
            price: true,
            options: { select: { price: true } },
          },
        },
      },
    }),
  ]);

  const stockEnabled = !!settings?.stockEnabled;

  const [products, items, recipe, movements, entries] = stockEnabled
    ? await Promise.all([
        prisma.product.findMany({
          where: { tenantId },
          select: { id: true, name: true, price: true, discountPrice: true, available: true },
        }),
        prisma.stockItem.findMany({
          where: { tenantId },
          select: {
            id: true,
            name: true,
            unit: true,
            unitLabel: true,
            quantity: true,
            minQuantity: true,
            lastCost: true,
            active: true,
          },
        }),
        prisma.recipeLine.findMany({
          where: { tenantId },
          select: { productId: true, itemId: true, quantity: true, appliesTo: true },
        }),
        prisma.stockMovement.findMany({
          where: {
            tenantId,
            type: { in: ["SALE", "REVERSAL", "WASTE"] },
            occurredAt: { gte: new Date(now.getTime() - MOVEMENTS_DAYS * DAY_MS) },
          },
          select: { itemId: true, type: true, delta: true, occurredAt: true },
        }),
        prisma.stockMovement.findMany({
          where: {
            tenantId,
            type: "ENTRY",
            unitCost: { not: null },
            occurredAt: { gte: new Date(now.getTime() - ENTRIES_DAYS * DAY_MS) },
          },
          orderBy: { occurredAt: "desc" },
          select: { itemId: true, unitCost: true, occurredAt: true },
        }),
      ])
    : [[], [], [], [], []];

  const input: EngineInput = {
    now,
    stockEnabled,
    stockStartedAt: settings?.stockStartedAt ?? null,
    firstOrderAt: first?.createdAt ?? null,
    orders: orders.map((o) => ({
      createdAt: o.createdAt,
      orderType: o.orderType,
      total: o.total,
      items: o.items.map((it) => ({
        productId: it.productId,
        name: it.productName,
        quantity: it.quantity,
        price: it.price,
        optionsPrice: it.options.reduce((s, op) => s + op.price, 0),
      })),
    })),
    products,
    items: items.map((i) => ({
      ...i,
      quantity: Number(i.quantity.toString()),
      minQuantity: Number(i.minQuantity.toString()),
    })),
    recipe: recipe.map((r) => ({ ...r, quantity: Number(r.quantity.toString()) })),
    movements: movements.map((m) => ({
      itemId: m.itemId,
      type: m.type as "SALE" | "REVERSAL" | "WASTE",
      delta: Number(m.delta.toString()),
      occurredAt: m.occurredAt,
    })),
    entries: entries.map((e) => ({
      itemId: e.itemId,
      unitCost: e.unitCost as number,
      occurredAt: e.occurredAt,
    })),
  };
  return buildIntelligence(input);
}
