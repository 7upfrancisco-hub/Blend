"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import type { MyIntegrationsDTO } from "@/lib/integrations-shared";
import {
  CBTE_LABELS,
  FISCAL_MODE_LABELS,
  TAX_CONDITION_LABELS,
  formatCuit,
  isValidCuit,
  type FiscalConfigDTO,
  type FiscalInvoiceDTO,
  type FiscalMode,
} from "@/lib/fiscal-shared";
import { printFiscalTicket } from "@/lib/fiscal-ticket";

// Factura electrónica de ARCA (integración paga): datos fiscales del local, los pasos para
// autorizar a Blend en ARCA y los comprobantes emitidos. La factura se emite desde cada
// pedido (Pedidos > Emitir factura).

const inputCls =
  "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-neutral-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

export default function FacturaElectronicaClient() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [config, setConfig] = useState<FiscalConfigDTO | null>(null);
  const [invoices, setInvoices] = useState<FiscalInvoiceDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<FiscalConfigDTO>("/api/admin/fiscal")
      .then(setConfig)
      .catch((err: ApiError) => setError(err.message));
    apiFetch<FiscalInvoiceDTO[]>("/api/admin/fiscal/invoices")
      .then(setInvoices)
      .catch((err: ApiError) => setError(err.message));
  }, []);

  useEffect(() => {
    apiFetch<MyIntegrationsDTO>("/api/admin/integrations")
      .then((d) => {
        const on = d.items.find((i) => i.key === "arca")?.status === "ACTIVE";
        setEnabled(on);
        if (on) load();
      })
      .catch((err: ApiError) => setError(err.message));
  }, [load]);

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Factura electrónica</h2>
      <p className="mb-6 max-w-2xl text-sm text-neutral-500">
        Emití facturas electrónicas de ARCA desde cada pedido y entregá el ticket con el QR oficial. Por ahora
        para Monotributo (Factura C).
      </p>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {enabled === false ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-neutral-700">La integración de Factura electrónica no está activa en tu local.</p>
          <Link
            href="/admin/integraciones"
            className="mt-3 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
          >
            Ver integraciones
          </Link>
        </div>
      ) : !config ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : (
        <div className="space-y-6">
          {config.profile?.mode === "TEST" && (
            <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <strong>Modo pruebas.</strong> Los comprobantes que emitas ahora se piden al entorno de pruebas de ARCA y{" "}
              <strong>no tienen valor fiscal</strong>. Cuando esté todo listo, pasá a Producción en los datos fiscales.
            </p>
          )}
          <DelegationSteps config={config} />
          <ProfileForm config={config} onSaved={load} />
          <InvoiceList invoices={invoices} />
        </div>
      )}
    </div>
  );
}

function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="ml-2 rounded border border-neutral-300 px-2 py-0.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
    >
      {copied ? "Copiado" : "Copiar"}
    </button>
  );
}

function DelegationSteps({ config }: { config: FiscalConfigDTO }) {
  const { blendCuit, blendAlias } = config;
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h3 className="text-lg font-bold text-navy-900">1. Autorizá a Blend en ARCA</h3>
      <p className="mt-1 text-sm text-neutral-600">
        Para que Blend pueda emitir por tu CUIT, tenés que delegarle el servicio de factura electrónica. Lo hacés vos,
        con tu clave fiscal; Blend nunca la ve ni la guarda, y podés quitar el permiso cuando quieras.
      </p>
      {!blendCuit || !blendAlias ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          Blend todavía está terminando de configurar su conexión con ARCA. Cuando esté lista vas a ver acá los datos
          para completar el paso.
        </p>
      ) : (
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-neutral-700">
          <li>
            Entrá a ARCA con tu CUIT y clave fiscal y abrí <strong>Administrador de Relaciones de Clave Fiscal</strong>.
          </li>
          <li>
            Elegí <strong>Nueva relación</strong> y buscá el servicio{" "}
            <strong>ARCA &gt; WebServices &gt; Facturación Electrónica</strong> (wsfe).
          </li>
          <li>
            En <strong>Representante</strong> poné el CUIT de Blend: <strong>{formatCuit(blendCuit)}</strong>
            <CopyValue value={blendCuit} /> y elegí el computador fiscal <strong>{blendAlias}</strong>
            <CopyValue value={blendAlias} />.
          </li>
          <li>
            Confirmá. Además, tené dado de alta un punto de venta tipo{" "}
            <strong>&ldquo;Factura electrónica - Web Services&rdquo;</strong> (Administración de Puntos de Venta y
            Domicilios) y cargá su número abajo.
          </li>
        </ol>
      )}
    </section>
  );
}

function ProfileForm({ config, onSaved }: { config: FiscalConfigDTO; onSaved: () => void }) {
  const p = config.profile;
  const [cuit, setCuit] = useState(p ? formatCuit(p.cuit) : "");
  const [legalName, setLegalName] = useState(p?.legalName ?? "");
  const [pointOfSale, setPointOfSale] = useState(p ? String(p.pointOfSale) : "");
  const [address, setAddress] = useState(p?.businessAddress ?? "");
  const [activityStart, setActivityStart] = useState(p?.activityStartDate ?? "");
  const [grossIncome, setGrossIncome] = useState(p?.grossIncomeNumber ?? "");
  const [mode, setMode] = useState<FiscalMode>(p?.mode ?? "TEST");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (!isValidCuit(cuit)) return setError("El CUIT no es válido (revisá los 11 dígitos).");
    const pos = Number(pointOfSale);
    if (!Number.isInteger(pos) || pos < 1) return setError("Cargá el número de punto de venta.");
    setSaving(true);
    try {
      await apiFetch("/api/admin/fiscal/profile", {
        method: "PUT",
        body: JSON.stringify({
          cuit,
          legalName,
          pointOfSale: pos,
          businessAddress: address,
          activityStartDate: activityStart || null,
          grossIncomeNumber: grossIncome.trim() || null,
          mode,
        }),
      });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h3 className="text-lg font-bold text-navy-900">2. Datos fiscales del local</h3>
      <p className="mt-1 text-sm text-neutral-600">
        Salen impresos en cada ticket. Tienen que coincidir con tu inscripción en ARCA.
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="CUIT">
          <input
            className={inputCls}
            value={cuit}
            onChange={(e) => setCuit(e.target.value)}
            placeholder="20-12345678-6"
            inputMode="numeric"
          />
        </Field>
        <Field label="Razón social">
          <input className={inputCls} value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} />
        </Field>
        <Field label="Condición frente al IVA">
          <input className={inputCls + " bg-neutral-50"} value={TAX_CONDITION_LABELS.MONOTRIBUTO} readOnly />
        </Field>
        <Field label="Punto de venta" hint="El de tipo “Factura electrónica - Web Services”, sin ceros adelante.">
          <input
            className={inputCls}
            value={pointOfSale}
            onChange={(e) => setPointOfSale(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            maxLength={5}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Domicilio comercial">
            <input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} />
          </Field>
        </div>
        <Field label="Inicio de actividades (opcional)">
          <input type="date" className={inputCls} value={activityStart} onChange={(e) => setActivityStart(e.target.value)} />
        </Field>
        <Field label="Ingresos Brutos (opcional)">
          <input className={inputCls} value={grossIncome} onChange={(e) => setGrossIncome(e.target.value)} maxLength={30} />
        </Field>
        <Field
          label="Entorno"
          hint={
            mode === "PRODUCTION" && !config.certificateReady.PRODUCTION
              ? "Blend todavía no tiene el certificado de producción cargado."
              : "Pruebas: sin valor fiscal. Producción: comprobantes reales."
          }
        >
          <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as FiscalMode)}>
            {(Object.keys(FISCAL_MODE_LABELS) as FiscalMode[]).map((m) => (
              <option key={m} value={m}>
                {FISCAL_MODE_LABELS[m]}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p>}
      {saved && <p className="mt-4 rounded-lg bg-green-50 px-4 py-2.5 text-sm text-green-700">Datos guardados.</p>}

      <button
        type="submit"
        disabled={saving}
        className="mt-4 rounded-lg bg-brand-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
      >
        {saving ? "Guardando..." : "Guardar datos"}
      </button>
    </form>
  );
}

function InvoiceList({ invoices }: { invoices: FiscalInvoiceDTO[] | null }) {
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <h3 className="text-lg font-bold text-navy-900">3. Comprobantes emitidos</h3>
      <p className="mt-1 text-sm text-neutral-600">Se emiten desde cada pedido. Acá ves los últimos.</p>
      {!invoices ? (
        <p className="mt-3 text-sm text-neutral-500">Cargando...</p>
      ) : invoices.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-500">Todavía no emitiste ningún comprobante.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="py-2 pr-4">Comprobante</th>
                <th className="py-2 pr-4">Fecha</th>
                <th className="py-2 pr-4 text-right">Total</th>
                <th className="py-2 pr-4">CAE</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => {
                const label = CBTE_LABELS[i.cbteTipo];
                return (
                  <tr key={i.id} className="border-t border-neutral-100">
                    <td className="py-2 pr-4">
                      <span className="font-semibold text-neutral-800">
                        {label ? `${label.name} ${label.letter}` : `Tipo ${i.cbteTipo}`} {i.voucherNumber}
                      </span>
                      {i.mode === "TEST" && (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                          Prueba
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-4 text-neutral-600">{i.issuedAt.split("-").reverse().join("/")}</td>
                    <td className="py-2 pr-4 text-right font-semibold text-neutral-800">
                      {i.kind === "CREDIT_NOTE" ? "-" : ""}
                      {formatCurrency(i.total)}
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs text-neutral-500">{i.cae}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void printFiscalTicket(i)}
                        className="text-sm font-semibold text-brand-700 hover:underline"
                      >
                        Imprimir ticket
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
