"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import { type MyBillingDTO, billingState, fmtDay } from "@/lib/billing-shared";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";

type Metrics = {
  orders: number;
  revenue: number;
};

type Settings = {
  storeName: string;
};

const GROUPS = [
  {
    title: "Pedidos",
    links: [
      {
        href: "/comanda",
        label: "Comanda",
        desc: "Tablero de cocina en vivo",
      },
      {
        href: "/admin/pedidos",
        label: "Historial",
        desc: "Pedidos finalizados y cancelados",
      },
    ],
  },
  {
    title: "Mi menú",
    links: [
      {
        href: "/admin/categorias",
        label: "Categorías",
        desc: "Secciones de la carta y su orden",
      },
      {
        href: "/admin/productos",
        label: "Productos",
        desc: "Precios, descuentos, canal y stock",
      },
      {
        href: "/admin/adicionales",
        label: "Adicionales",
        desc: "Guarniciones, salsas, quitar ingredientes",
      },
      {
        href: "/admin/stock",
        label: "Stock",
        desc: "Insumos, entradas, mermas y alertas",
      },
    ],
  },
  {
    title: "Métricas",
    links: [
      {
        href: "/admin/metricas",
        label: "Métricas e historial",
        desc: "Ventas por día, categoría y mes",
      },
      {
        href: "/admin/clientes",
        label: "Clientes",
        desc: "Quién compró, cuánto y sus direcciones",
      },
    ],
  },
  {
    title: "Marketing",
    links: [
      {
        href: "/admin/cupones",
        label: "Cupones",
        desc: "Códigos de descuento para el checkout",
      },
      {
        href: "/admin/descuentos",
        label: "Descuentos",
        desc: "Directo, 2x1/Combo, medio de pago o envío gratis",
      },
      {
        href: "/admin/integraciones",
        label: "Integraciones",
        desc: "Funciones extra para tu local",
      },
    ],
  },
];

export default function DashboardClient() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  // Facturado y ticket medio del mes en curso, del mismo endpoint que usa
  // /admin/metricas (pedidos aceptados). Solo se muestra acá; no cambia esa
  // pantalla.
  const [month, setMonth] = useState<{
    revenue: number;
    avgTicket: number;
  } | null>(null);
  // "Mis facturas" (Fase 33): lo que el local le debe a Blend. Se carga una
  // sola vez (no con el refresco de 60s de los KPIs): cambia a lo sumo una
  // vez por mes o cuando Blend registra un pago.
  const [billing, setBilling] = useState<MyBillingDTO | null>(null);
  // Insumos bajos o sin stock (solo si el local activó el control de stock).
  const [stockAlerts, setStockAlerts] = useState<{ low: number; out: number } | null>(null);

  // Fidelización (integración paga): el acceso solo aparece si el local la tiene activa.
  const [loyaltyActive, setLoyaltyActive] = useState(false);
  // Blend Intelligence (integración paga): mismo criterio.
  const [intelligenceActive, setIntelligenceActive] = useState(false);

  useEffect(() => {
    apiFetch<MyBillingDTO>("/api/admin/billing").then(setBilling).catch(() => {});
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then((d) => {
        setLoyaltyActive(d.items.find((i) => i.key === "loyalty")?.status === "ACTIVE");
        setIntelligenceActive(d.items.find((i) => i.key === "intelligence")?.status === "ACTIVE");
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    function load() {
      apiFetch<Metrics>("/api/admin/metrics").then(setMetrics).catch(() => {});
      apiFetch<Settings>("/api/admin/settings").then(setSettings).catch(() => {});
      apiFetch<{ enabled: boolean; low: number; out: number }>("/api/admin/stock/summary")
        .then((r) => setStockAlerts(r.enabled ? { low: r.low, out: r.out } : null))
        .catch(() => {});
      apiFetch<{ summary: { revenue: number; avgTicket: number } }>(
        "/api/admin/metrics/history"
      )
        .then((h) =>
          setMonth({
            revenue: h.summary.revenue,
            avgTicket: h.summary.avgTicket,
          })
        )
        .catch(() => {});
    }
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, []);

  const today = new Date().toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/Argentina/Buenos_Aires",
  });

  const showBilling = !!billing && (billing.active || billing.invoices.length > 0);

  const main = (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy-900">
            {settings?.storeName ?? "Panel"}
          </h2>
          <p className="text-sm capitalize text-neutral-500">{today}</p>
          {showBilling && <BillingLine billing={billing} />}
        </div>
        <Link
          href="/comanda"
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
        >
          Abrir comanda
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Pedidos hoy" value={metrics ? metrics.orders : "—"} />
        <Kpi
          label="Facturado hoy"
          value={metrics ? formatCurrency(metrics.revenue) : "—"}
        />
        <Kpi
          label="Ticket medio mes"
          value={month ? formatCurrency(month.avgTicket) : "—"}
        />
        <Kpi
          label="Facturado mes"
          value={month ? formatCurrency(month.revenue) : "—"}
        />
      </div>

      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
        {GROUPS.map((group) =>
          group.title === "Métricas" && intelligenceActive
            ? {
                ...group,
                links: [
                  ...group.links,
                  {
                    href: "/admin/inteligencia",
                    label: "Blend Intelligence",
                    desc: "Alertas, compra sugerida y rentabilidad",
                  },
                ],
              }
            : group
        ).map((group) =>
          group.title === "Marketing" && loyaltyActive
            ? {
                ...group,
                links: [
                  ...group.links.filter((l) => l.href !== "/admin/integraciones"),
                  {
                    href: "/admin/fidelizacion",
                    label: "Fidelización",
                    desc: "Programas de compras y beneficios para tus clientes",
                  },
                  ...group.links.filter((l) => l.href === "/admin/integraciones"),
                ],
              }
            : group
        ).map((group) => (
          <section key={group.title}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">
              {group.title}
            </h3>
            <ul>
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="-mx-3 block rounded-lg px-3 py-2 transition hover:bg-white hover:shadow-sm"
                  >
                    <span className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                      {link.label}
                      {link.href === "/admin/stock" &&
                        stockAlerts &&
                        stockAlerts.low + stockAlerts.out > 0 && (
                          <span
                            className={
                              "rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none text-white " +
                              (stockAlerts.out > 0 ? "bg-red-600" : "bg-amber-500")
                            }
                            title={`${stockAlerts.out} sin stock · ${stockAlerts.low} con stock bajo`}
                          >
                            {stockAlerts.low + stockAlerts.out}
                          </span>
                        )}
                    </span>
                    <span className="block text-xs text-neutral-400">
                      {link.desc}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );

  return main;
}

// Estado de "Mis facturas" en una línea chica y gris bajo la fecha: está a mano
// pero no le quita ancho ni protagonismo al resto del Dashboard. Solo cuando hay
// saldo para pagar el monto se destaca en el color de marca.
function BillingLine({ billing }: { billing: MyBillingDTO }) {
  const owes = billing.balanceDue > 0;
  const state = billingState(billing.billingStartsAt);
  const inTrial = state.kind === "trial" && !owes;
  return (
    <Link
      href="/admin/facturacion"
      className="mt-0.5 inline-block text-xs text-neutral-400 transition hover:text-neutral-700"
    >
      Facturas ·{" "}
      {owes ? (
        <span className="font-semibold text-brand-700">
          Saldo a pagar {formatCurrency(billing.balanceDue)}
        </span>
      ) : inTrial ? (
        <>Prueba gratuita hasta el {fmtDay(state.until)}</>
      ) : (
        <>Estás al día</>
      )}
      {billing.nextInvoiceAt && (
        <>
          {" "}
          · {inTrial ? "Primera factura" : "Próxima factura"} {fmtDay(billing.nextInvoiceAt)}
        </>
      )}{" "}
      ›
    </Link>
  );
}

function Kpi({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-xs uppercase tracking-wide text-neutral-400">{label}</p>
      <p
        className={
          "mt-1 text-2xl font-bold " +
          (accent ? "text-amber-600" : "text-neutral-900")
        }
      >
        {value}
      </p>
    </div>
  );
}

