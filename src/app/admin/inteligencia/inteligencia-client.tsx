"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";
import {
  TAB_LABELS,
  type InsightDTO,
  type IntelligenceDTO,
  type IntelligenceTab,
} from "@/lib/intelligence-shared";
import { InsightCard, NotReady } from "./intel-parts";
import { ProfitabilityTab, PurchaseTab, SalesTab } from "./intel-tables";

// Blend Intelligence V1 (integración paga): interpreta los datos que Blend ya tiene
// y los convierte en mensajes simples. Solo lee: no cambia precios ni compra nada.

const TABS = Object.keys(TAB_LABELS) as IntelligenceTab[];

export default function InteligenciaClient() {
  const [tab, setTab] = useState<IntelligenceTab>("resumen");
  const [focus, setFocus] = useState<string | null>(null);
  // null = todavía no se sabe; false = el local no tiene la integración activa.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [data, setData] = useState<IntelligenceDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then((d) => {
        const on = d.items.find((i) => i.key === "intelligence")?.status === "ACTIVE";
        setEnabled(on);
        if (!on) return;
        return apiFetch<IntelligenceDTO>("/api/admin/intelligence").then(setData);
      })
      .catch((err: ApiError) => setError(err.message));
  }, []);

  function open(insight: InsightDTO) {
    setTab(insight.tab);
    // En Alertas el dato es el propio mensaje; en el resto, una fila de la tabla.
    setFocus(insight.tab === "alertas" ? insight.id : insight.ref);
  }

  function goTab(t: IntelligenceTab) {
    setTab(t);
    setFocus(null);
  }

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Blend Intelligence</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Blend interpreta tus ventas, recetas, stock y costos y te dice qué está pasando, por qué importa y
        qué conviene revisar. Son estimaciones y avisos basados en tus datos: no cambia precios ni compra
        nada por su cuenta.
      </p>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {enabled === false ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-neutral-700">
            La integración de Blend Intelligence no está activa en tu local.
          </p>
          <Link
            href="/admin/integraciones"
            className="mt-3 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Ver integraciones
          </Link>
        </div>
      ) : !data ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap gap-1 border-b border-neutral-200">
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => goTab(t)}
                className={
                  "-mb-px border-b-2 px-4 py-2 text-sm font-medium transition " +
                  (tab === t
                    ? "border-brand-600 text-brand-700"
                    : "border-transparent text-neutral-500 hover:text-neutral-800")
                }
              >
                {TAB_LABELS[t]}
              </button>
            ))}
          </div>

          {tab === "resumen" && <Summary data={data} onOpen={open} />}
          {tab === "alertas" && <Alerts data={data} focus={focus} />}
          {tab === "compra" && <PurchaseTab data={data.purchase} focus={focus} />}
          {tab === "rentabilidad" && <ProfitabilityTab data={data.profitability} focus={focus} />}
          {tab === "ventas" && <SalesTab data={data.sales} focus={focus} />}
        </>
      )}
    </div>
  );
}

function Summary({
  data,
  onOpen,
}: {
  data: IntelligenceDTO;
  onOpen: (insight: InsightDTO) => void;
}) {
  if (data.priorities.length === 0) {
    // Sin mensajes: explicar por qué (poco historial, sin stock) en vez de un
    // "todo bien" que no se puede afirmar.
    const reasons = [
      data.sales.reason,
      !data.stockEnabled
        ? "El control de stock no está activado: sin él no hay alertas de stock, compra sugerida ni rentabilidad."
        : data.purchase.reason,
    ].filter((r): r is string => !!r);
    return (
      <div className="flex flex-col gap-3">
        <NotReady reason="Por ahora no hay nada importante para avisarte." />
        {reasons.map((r) => (
          <p key={r} className="text-sm text-neutral-500">
            {r}
          </p>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-neutral-500">Lo más importante para revisar ahora:</p>
      {data.priorities.map((i) => (
        <InsightCard key={i.id} insight={i} onOpen={onOpen} />
      ))}
      <p className="mt-1 text-xs text-neutral-500">
        Actualizado {new Date(data.generatedAt).toLocaleString("es-AR")}. Los mensajes marcados como
        estimación salen de cuentas sobre tu historial reciente.
      </p>
    </div>
  );
}

function Alerts({ data, focus }: { data: IntelligenceDTO; focus: string | null }) {
  const alerts = data.insights.filter((i) => i.tab === "alertas");

  useEffect(() => {
    if (!focus) return;
    document.getElementById(`insight-${focus}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus]);

  if (!data.stockEnabled) {
    return (
      <div className="flex flex-col gap-3">
        <NotReady reason="Las alertas de stock, costos y merma necesitan el control de stock activado en tu local." />
        {alerts.length > 0 && alerts.map((i) => <InsightCard key={i.id} insight={i} highlight={focus === i.id} />)}
      </div>
    );
  }
  if (alerts.length === 0) {
    return (
      <NotReady
        reason={
          "No hay alertas por ahora: ningún insumo bajo el mínimo ni subas de costo." +
          (data.sales.reason ? " Las caídas de ventas todavía no se pueden evaluar (poco historial)." : "")
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {alerts.map((i) => (
        <InsightCard key={i.id} insight={i} highlight={focus === i.id} />
      ))}
    </div>
  );
}
