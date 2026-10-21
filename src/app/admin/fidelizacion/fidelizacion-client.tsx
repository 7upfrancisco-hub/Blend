"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";
import SummaryTab from "./summary-tab";
import ProgramsTab from "./programs-tab";
import ClientsTab from "./clients-tab";
import RewardsTab from "./rewards-tab";
import SurprisesTab from "./surprises-tab";

// Fidelización de clientes (Fase 35, integración paga): el local define programas
// (por compras o por monto), Blend registra el avance de cada cliente al entregar
// los pedidos y emite los beneficios, que el cliente usa desde la carta.

type Tab = "resumen" | "programas" | "sorpresas" | "clientes" | "beneficios";

const TABS: { id: Tab; label: string }[] = [
  { id: "resumen", label: "Resumen" },
  { id: "programas", label: "Programas" },
  { id: "sorpresas", label: "Sorpresas" },
  { id: "clientes", label: "Clientes" },
  { id: "beneficios", label: "Beneficios emitidos" },
];

export default function FidelizacionClient() {
  const [tab, setTab] = useState<Tab>("resumen");
  // null = todavía no se sabe; false = el local no tiene la integración activa.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  // Sorpresas: extensión de Fidelización que Blend activa por local (la pestaña solo aparece si está).
  const [surprises, setSurprises] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then((d) => {
        setEnabled(d.items.find((i) => i.key === "loyalty")?.status === "ACTIVE");
        setSurprises(d.items.find((i) => i.key === "surprise")?.status === "ACTIVE");
      })
      .catch((err: ApiError) => setError(err.message));
  }, []);

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Fidelización</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Premiá a tus clientes por volver: definís una regla una sola vez y Blend suma el avance,
        desbloquea el beneficio y lo aplica en el checkout.
      </p>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {enabled === null ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : enabled === false ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-neutral-700">
            La integración de Fidelización no está activa en tu local.
          </p>
          <Link
            href="/admin/integraciones"
            className="mt-3 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Ver integraciones
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap gap-1 border-b border-neutral-200">
            {TABS.filter((t) => t.id !== "sorpresas" || surprises).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={
                  "-mb-px border-b-2 px-4 py-2 text-sm font-medium transition " +
                  (tab === t.id
                    ? "border-brand-600 text-brand-700"
                    : "border-transparent text-neutral-500 hover:text-neutral-800")
                }
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === "resumen" && <SummaryTab onGoPrograms={() => setTab("programas")} />}
          {tab === "programas" && <ProgramsTab />}
          {tab === "sorpresas" && surprises && <SurprisesTab />}
          {tab === "clientes" && <ClientsTab />}
          {tab === "beneficios" && <RewardsTab />}
        </>
      )}
    </div>
  );
}
