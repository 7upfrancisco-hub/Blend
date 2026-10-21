"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import {
  type InvoiceDTO,
  type MyBillingDTO,
  billingState,
  INVOICE_PAYMENT_METHOD_LABELS,
  fmtDay,
  isOverdue,
  periodLabel,
  planRangeLabel,
} from "@/lib/billing-shared";
import { downloadInvoiceReport } from "@/lib/invoice-pdf";
import { blendWhatsappLink } from "@/lib/blend-contact";

// Mensaje prearmado para mandarle a Blend el comprobante de pago: dice de qué local es y, si hay
// facturas pendientes, cuáles está pagando, así se puede registrar el pago sin preguntar nada.
function receiptMessage(data: MyBillingDTO): string {
  const pending = data.invoices.filter((i) => i.status === "PENDING");
  const lines = pending.map(
    (i) =>
      `- N° ${String(i.number).padStart(6, "0")} (${periodLabel(i.period)}): ${formatCurrency(i.total)}`
  );
  return [
    "Hola! Te envío el comprobante de pago de mi factura de Blend.",
    `Local: ${data.tenantName}`,
    ...(lines.length > 0 ? ["Facturas:", ...lines, `Total: ${formatCurrency(data.balanceDue)}`] : []),
  ].join("\n");
}

// "Mis facturas" (Fase 33): lo que el local le debe a Blend, lo que va del
// mes, su tarifa y el historial con el comprobante PDF de cada factura. Solo
// lectura: el pago lo registra Blend.
export default function FacturacionClient() {
  const [data, setData] = useState<MyBillingDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfId, setPdfId] = useState<string | null>(null);

  async function downloadPdf(inv: InvoiceDTO, paymentInfo: string | null) {
    setPdfId(inv.id);
    try {
      await downloadInvoiceReport(inv, paymentInfo, `/api/admin/billing/invoices/${inv.id}/orders`);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setPdfId(null);
    }
  }

  useEffect(() => {
    apiFetch<MyBillingDTO>("/api/admin/billing")
      .then(setData)
      .catch((err: ApiError) => setError(err.message));
  }, []);

  return (
    <div>
      <h2 className="mb-1 text-2xl font-bold text-navy-900">Mi plan y facturas</h2>
      <p className="mb-6 text-sm text-neutral-500">
        Lo que Blend te cobra por el servicio: un abono mensual según el plan que
        te corresponde por la cantidad de pedidos del mes.
      </p>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {!data ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : !data.active && data.invoices.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500 shadow-sm">
          Todavía no tenés facturación activa con Blend.
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          {(() => {
            const state = billingState(data.billingStartsAt);
            if (state.kind !== "trial") return null;
            return (
              <div className="rounded-2xl border border-sky-200 bg-sky-50 px-5 py-4 text-sm text-sky-800">
                <span className="font-semibold">
                  Estás en prueba gratuita hasta el {fmtDay(state.until)}.
                </span>{" "}
                Hasta ese día Blend no te cobra nada.
                {data.nextInvoiceAt &&
                  ` Tu primera factura sale el ${fmtDay(data.nextInvoiceAt)}.`}
              </div>
            );
          })()}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div
              className={
                "rounded-2xl border p-5 shadow-sm " +
                (data.balanceDue > 0
                  ? "border-brand-200 bg-brand-50"
                  : "border-neutral-200 bg-white")
              }
            >
              <p className="text-xs uppercase tracking-wide text-neutral-400">Saldo a pagar</p>
              <p
                className={
                  "mt-1 text-2xl font-bold " +
                  (data.balanceDue > 0 ? "text-brand-700" : "text-neutral-900")
                }
              >
                {formatCurrency(data.balanceDue)}
              </p>
              <p className="mt-0.5 text-xs text-neutral-400">
                {data.pendingCount === 0
                  ? "Estás al día"
                  : `${data.pendingCount} factura${data.pendingCount === 1 ? "" : "s"} pendiente${data.pendingCount === 1 ? "" : "s"}`}
              </p>
            </div>
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="text-xs uppercase tracking-wide text-neutral-400">
                {periodLabel(data.currentPeriod)}, a hoy
              </p>
              <p className="mt-1 text-2xl font-bold text-neutral-900">
                {data.current ? formatCurrency(data.current.total) : "—"}
              </p>
              {data.current && (
                <p className="mt-0.5 text-xs text-neutral-400">
                  {data.current.orderCount} pedidos · plan {data.current.planName}
                  {data.current.lines.length > 0 &&
                    ` + ${data.current.lines.length === 1 ? "1 integración" : `${data.current.lines.length} integraciones`}`}
                </p>
              )}
            </div>
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="text-xs uppercase tracking-wide text-neutral-400">Próxima factura</p>
              <p className="mt-1 text-2xl font-bold text-neutral-900">
                {data.nextInvoiceAt ? fmtDay(data.nextInvoiceAt) : "—"}
              </p>
            </div>
          </div>

          {(() => {
            // El botón del comprobante se ve siempre; los datos de pago, solo si hay saldo.
            const owes = data.balanceDue > 0;
            const showInfo = owes && !!data.paymentInfo;
            const waLink = blendWhatsappLink(receiptMessage(data));
            if (!showInfo && !waLink) return null;
            return (
              <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
                <h3 className="mb-1 text-sm font-semibold text-navy-900">
                  {owes ? "Cómo pagar" : "Comprobante de pago"}
                </h3>
                {showInfo && (
                  <p className="whitespace-pre-line text-sm text-neutral-700">{data.paymentInfo}</p>
                )}
                {waLink && (
                  <div className={showInfo ? "mt-4 border-t border-neutral-100 pt-4" : ""}>
                    <p className="mb-3 text-sm text-neutral-600">
                      {owes
                        ? "Cuando pagues, mandanos el comprobante por WhatsApp para que registremos el pago."
                        : "Si pagaste una factura, mandanos el comprobante por WhatsApp para que registremos el pago."}
                    </p>
                    <a
                      href={waLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                    >
                      Enviar comprobante por WhatsApp
                    </a>
                  </div>
                )}
              </div>
            );
          })()}

          {data.tiers.length > 0 && (
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <h3 className="mb-3 text-sm font-semibold text-navy-900">Planes</h3>
              <ul className="divide-y divide-neutral-100 text-sm">
                {data.tiers.map((t, i) => {
                  const reached = data.current?.planName === t.name;
                  return (
                    <li
                      key={i}
                      className={
                        "flex flex-wrap justify-between gap-x-4 py-2 " +
                        (reached ? "font-semibold text-brand-700" : "text-neutral-700")
                      }
                    >
                      <span>
                        <span className="font-semibold">{t.name}</span>
                        <span className={reached ? "" : "text-neutral-500"}>
                          {" "}
                          · {planRangeLabel(data.tiers, i)}
                        </span>
                        {reached && " · tu plan este mes"}
                      </span>
                      <span>{formatCurrency(t.price)}/mes</span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-neutral-400">
                El plan se define a fin de mes según tus pedidos aceptados; los
                cancelados o rechazados no cuentan.
              </p>
            </div>
          )}

          <div>
            <h3 className="mb-3 text-lg font-bold text-navy-900">Historial</h3>
            {data.invoices.length === 0 ? (
              <p className="text-sm text-neutral-400">
                Todavía no tenés facturas. La primera sale el{" "}
                {data.nextInvoiceAt ? fmtDay(data.nextInvoiceAt) : "mes que viene"}.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-neutral-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-neutral-50 text-neutral-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Período</th>
                      <th className="px-4 py-3 font-medium">Pedidos</th>
                      <th className="px-4 py-3 font-medium">Total</th>
                      <th className="px-4 py-3 font-medium">Estado</th>
                      <th className="px-4 py-3 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-4 py-3 text-neutral-800">
                          {periodLabel(inv.period)}
                          <span className="block font-mono text-xs text-neutral-400">
                            N° {String(inv.number).padStart(6, "0")}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-neutral-600">{inv.orderCount}</td>
                        <td className="px-4 py-3 font-semibold text-neutral-900">
                          {formatCurrency(inv.total)}
                          {inv.lines.length > 0 && (
                            <span className="block text-xs font-normal text-neutral-400">
                              Plan {formatCurrency(inv.planAmount)}
                              {inv.lines.map((l, i) => (
                                <span key={i} className="block">
                                  + {l.description.replace(/ - integración$/, "")}{" "}
                                  {formatCurrency(l.amount)}
                                </span>
                              ))}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {inv.status === "PAID" ? (
                            <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">
                              Pagada
                            </span>
                          ) : isOverdue(inv) ? (
                            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
                              Vencida
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                              Pendiente
                            </span>
                          )}
                          <span className="mt-0.5 block text-xs text-neutral-400">
                            {inv.status === "PAID" && inv.paidAt
                              ? `${fmtDay(inv.paidAt)}${
                                  inv.paymentMethod
                                    ? ` · ${INVOICE_PAYMENT_METHOD_LABELS[inv.paymentMethod]}`
                                    : ""
                                }`
                              : `Vence ${fmtDay(inv.dueAt)}`}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => downloadPdf(inv, data.paymentInfo)}
                            disabled={pdfId === inv.id}
                            className="text-xs font-semibold text-brand-700 hover:underline disabled:opacity-50"
                          >
                            {pdfId === inv.id ? "Generando..." : "Informe PDF"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
