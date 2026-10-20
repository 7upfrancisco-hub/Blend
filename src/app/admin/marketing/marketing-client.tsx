"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";
import {
  CHANNELS,
  TAB_LABELS,
  type MarketingSummaryDTO,
  type MarketingTab,
} from "@/lib/marketing-shared";
import type { CampaignsListDTO } from "@/lib/marketing-campaigns-shared";
import AudiencesTab from "./audiences-tab";
import CampaignsTab from "./campaigns-tab";
import TemplatesTab from "./templates-tab";

// Blend Marketing (integración paga): convierte los clientes y pedidos que Blend ya
// tiene en acciones comerciales medibles. Por ahora solo muestra datos reales; las
// campañas, audiencias y plantillas se suman por etapas.

const TABS = Object.keys(TAB_LABELS) as MarketingTab[];

export default function MarketingClient() {
  const [tab, setTab] = useState<MarketingTab>("resumen");
  // null = todavía no se sabe; false = el local no tiene la integración activa.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [data, setData] = useState<MarketingSummaryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Campañas y plantillas comparten datos: se cargan al abrir cualquiera de las dos pestañas.
  const [list, setList] = useState<CampaignsListDTO | null>(null);

  const loadList = useCallback(() => {
    apiFetch<CampaignsListDTO>("/api/admin/marketing/campaigns")
      .then((d) => {
        setList(d);
        setError(null);
      })
      .catch((err: ApiError) => setError(err.message));
  }, []);

  useEffect(() => {
    if ((tab === "campanas" || tab === "plantillas") && enabled && !list) loadList();
  }, [tab, enabled, list, loadList]);

  useEffect(() => {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then((d) => {
        const on = d.items.find((i) => i.key === "marketing")?.status === "ACTIVE";
        setEnabled(on);
        if (!on) return;
        return apiFetch<MarketingSummaryDTO>("/api/admin/marketing").then(setData);
      })
      .catch((err: ApiError) => setError(err.message));
  }, []);

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Blend Marketing</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Llegá al cliente indicado, con la oferta indicada, en el momento indicado. Blend usa los clientes y
        pedidos que ya tenés para armar audiencias y campañas, y mide cuántos volvieron y cuánto vendieron.
      </p>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {enabled === false ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-neutral-700">
            La integración de Blend Marketing no está activa en tu local.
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
                onClick={() => setTab(t)}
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

          {tab === "resumen" && <Summary data={data} onChannels={() => setTab("canales")} />}
          {tab === "audiencias" && <AudiencesTab />}
          {(tab === "campanas" || tab === "plantillas") &&
            (list ? (
              tab === "campanas" ? (
                <CampaignsTab data={list} reload={loadList} />
              ) : (
                <TemplatesTab data={list} reload={loadList} />
              )
            ) : (
              !error && <p className="text-neutral-500">Cargando...</p>
            ))}
          {tab === "canales" && <Channels />}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, note, prefix = "" }: { label: string; value: number; note: string; prefix?: string }) {
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-3xl font-bold text-navy-900">{prefix}{value.toLocaleString("es-AR")}</p>
      <p className="mt-1 text-xs text-neutral-500">{note}</p>
    </div>
  );
}

function Summary({
  data,
  onChannels,
}: {
  data: MarketingSummaryDTO;
  onChannels: () => void;
}) {
  const { total, withEmail } = data.customers;
  const { emailGranted, emailRevoked } = data.consent;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Stat label="Clientes registrados" value={total} note="Quienes hicieron al menos un pedido." />
        <Stat
          label="Con email cargado"
          value={withEmail}
          note="Tener el email no es lo mismo que haber aceptado recibir promociones."
        />
        <Stat
          label="Aceptaron promociones por email"
          value={emailGranted}
          note="Son los únicos a los que se les podría escribir. Lo aceptan con la casilla de la carta o lo registrás vos en la ficha del cliente."
        />
        <Stat
          label="Pidieron la baja"
          value={emailRevoked}
          note="No reciben promociones, aunque antes hayan aceptado."
        />
      </div>

      {data.results.sent > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Mensajes enviados" value={data.results.sent} note="Aceptados por el proveedor. Enviado no es lo mismo que entregado." />
          <Stat label="Mensajes entregados" value={data.results.delivered} note="Entrega confirmada por el proveedor." />
          <Stat label="Pedidos atribuidos" value={data.results.orders} note="Pedidos entregados que usaron un cupón de campaña." />
          <Stat
            label="Ventas atribuidas"
            value={data.results.revenue}
            prefix="$"
            note={`Con $${data.results.discountGiven.toLocaleString("es-AR")} de descuento. Es venta atribuida, no incremental.`}
          />
        </div>
      )}

      <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
        {data.campaigns.total === 0 ? (
          <>
            <p className="text-sm font-semibold text-navy-900">Todavía no hay campañas</p>
            <p className="mt-1 text-sm text-neutral-600">
              Armá la primera en la pestaña &ldquo;Campañas&rdquo;. Cuando se puedan enviar vas a ver acá
              cuántos clientes recibieron cada una, cuántos pedidos generó y cuánto vendió.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-semibold text-navy-900">
              {data.campaigns.drafts} {data.campaigns.drafts === 1 ? "campaña en borrador" : "campañas en borrador"}
              {data.campaigns.cancelled > 0 ? ` y ${data.campaigns.cancelled} cancelada${data.campaigns.cancelled === 1 ? "" : "s"}` : ""}
            </p>
            <p className="mt-1 text-sm text-neutral-600">
              Ninguna se envió todavía, así que no hay enviados, entregados, pedidos ni ventas para mostrar. Esos
              números aparecen cuando haya un canal conectado.
            </p>
          </>
        )}
      </div>

      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <p className="text-sm font-semibold text-amber-900">Envío de mensajes: próximamente</p>
        <p className="mt-1 text-sm text-amber-800">
          El envío de mails está en desarrollo. Hasta que se habilite, y cada cliente acepte recibir promociones,
          Blend no envía mensajes comerciales.
        </p>
        <button
          onClick={onChannels}
          className="mt-3 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
        >
          Ver canales
        </button>
      </div>

      <p className="text-xs text-neutral-500">
        Actualizado {new Date(data.generatedAt).toLocaleString("es-AR")}.
      </p>
    </div>
  );
}

function Channels() {
  return (
    <div className="flex flex-col gap-3">
      {CHANNELS.map((c) => (
        <div key={c.key} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold text-navy-900">{c.name}</p>
            {c.status === "available" ? (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                Disponible
              </span>
            ) : c.comingSoon ? (
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-700">
                Próximamente
              </span>
            ) : (
              <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-600">
                Pendiente de conexión
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-neutral-600">{c.detail}</p>
          {c.key === "carta" && (
            <Link
              href="/admin/personalizacion"
              className="mt-3 inline-block rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50"
            >
              Ir a Personalización
            </Link>
          )}
        </div>
      ))}
      <p className="text-xs text-neutral-500">
        El consentimiento de cada cliente se registra por canal: con la casilla opcional de la carta o a
        mano desde la ficha del cliente (Clientes). Un cliente sin consentimiento no recibe promociones, y
        los avisos de su pedido no dependen de esto.
      </p>
    </div>
  );
}
