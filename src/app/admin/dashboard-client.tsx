"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import { type MyBillingDTO, billingState, fmtDay } from "@/lib/billing-shared";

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

  useEffect(() => {
    apiFetch<MyBillingDTO>("/api/admin/billing").then(setBilling).catch(() => {});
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
        {GROUPS.map((group) => (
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

  if (!showBilling) return main;

  // Columna izquierda con "Mis facturas" (referencia visual que pasó el
  // usuario); en celular queda arriba de todo.
  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_1fr]">
      <BillingCard billing={billing} />
      {main}
    </div>
  );
}

function BillingCard({ billing }: { billing: MyBillingDTO }) {
  const owes = billing.balanceDue > 0;
  const state = billingState(billing.billingStartsAt);
  const inTrial = state.kind === "trial" && !owes;
  return (
    <aside className="flex flex-col items-center gap-3 self-start rounded-2xl border border-neutral-200 bg-white p-5 text-center shadow-sm">
      <p className="text-sm font-semibold text-navy-900">Mis facturas</p>
      {inTrial ? (
        <div>
          <p className="text-lg font-bold text-sky-700">Prueba gratuita</p>
          <p className="text-xs text-neutral-500">hasta el {fmtDay(state.until)}</p>
        </div>
      ) : (
        <div>
          <p
            className={
              "text-2xl font-bold " + (owes ? "text-brand-700" : "text-neutral-900")
            }
          >
            {formatCurrency(billing.balanceDue)}
          </p>
          <p className="text-xs text-neutral-400">
            {owes ? "Saldo a pagar" : "Estás al día"}
          </p>
        </div>
      )}
      <Link
        href="/admin/facturacion"
        className="w-full rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-50"
      >
        Ver facturas
      </Link>
      {billing.current && (
        <div className="w-full border-t border-neutral-100 pt-3">
          <p className="text-xs text-neutral-400">Tu plan este mes</p>
          <p className="text-sm font-bold text-navy-900">{billing.current.planName}</p>
          <p className="text-xs text-neutral-500">
            {billing.current.orderCount} pedidos · {formatCurrency(billing.current.total)}
          </p>
        </div>
      )}
      {billing.nextInvoiceAt && (
        <div>
          <p className="text-lg font-bold text-neutral-900">
            {fmtDay(billing.nextInvoiceAt)}
          </p>
          <p className="text-xs text-neutral-400">
            {inTrial ? "Primera factura" : "Próxima factura"}
          </p>
        </div>
      )}
    </aside>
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

