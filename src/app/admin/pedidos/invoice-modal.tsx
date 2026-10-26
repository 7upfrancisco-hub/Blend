"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import {
  CBTE_LABELS,
  DOC_CONSUMIDOR_FINAL,
  DOC_DNI,
  type FiscalInvoiceDTO,
  type OrderFiscalStatusDTO,
} from "@/lib/fiscal-shared";
import { printFiscalTicket } from "@/lib/fiscal-ticket";

// Factura electrónica de un pedido (integración "arca"): emitir, imprimir el ticket y anular con
// nota de crédito. Se abre desde el menú de acciones del pedido.

function Voucher({ inv, onPrint }: { inv: FiscalInvoiceDTO; onPrint: () => void }) {
  const label = CBTE_LABELS[inv.cbteTipo];
  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-neutral-900">
          {label ? `${label.name} ${label.letter}` : "Comprobante"} {inv.voucherNumber}
        </span>
        {inv.mode === "TEST" && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Prueba</span>
        )}
      </div>
      <p className="mt-1 text-neutral-600">
        {formatCurrency(inv.total)} · {inv.issuedAt.split("-").reverse().join("/")}
      </p>
      <p className="mt-1 font-mono text-xs text-neutral-500">CAE {inv.cae}</p>
      <button
        type="button"
        onClick={onPrint}
        className="mt-3 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700"
      >
        Imprimir ticket
      </button>
    </div>
  );
}

export default function InvoiceModal({
  orderId,
  orderLabel,
  total,
  onClose,
}: {
  orderId: string;
  orderLabel: string;
  total: number;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<OrderFiscalStatusDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [docType, setDocType] = useState<number>(DOC_CONSUMIDOR_FINAL);
  const [dni, setDni] = useState("");
  const [name, setName] = useState("");
  const [confirmingCredit, setConfirmingCredit] = useState(false);

  useEffect(() => {
    apiFetch<OrderFiscalStatusDTO>(`/api/admin/fiscal/orders/${orderId}`)
      .then(setStatus)
      .catch((err: ApiError) => setError(err.message));
  }, [orderId]);

  async function issue() {
    setError(null);
    setBusy(true);
    try {
      const invoice = await apiFetch<FiscalInvoiceDTO>(`/api/admin/fiscal/orders/${orderId}/invoice`, {
        method: "POST",
        body: JSON.stringify({
          docType,
          ...(docType === DOC_DNI ? { docNumber: dni } : {}),
          ...(name.trim() ? { name: name.trim() } : {}),
        }),
      });
      setStatus({ invoice, creditNote: null });
      void printFiscalTicket(invoice);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function annul() {
    setError(null);
    setBusy(true);
    try {
      const creditNote = await apiFetch<FiscalInvoiceDTO>(`/api/admin/fiscal/orders/${orderId}/credit-note`, {
        method: "POST",
      });
      setStatus((s) => (s ? { ...s, creditNote } : s));
      setConfirmingCredit(false);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-navy-900">Factura electrónica · {orderLabel}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md px-2 py-0.5 text-xl leading-none text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            ×
          </button>
        </div>

        {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        {!status ? (
          !error && <p className="text-sm text-neutral-500">Cargando...</p>
        ) : (
          <div className="space-y-4">
            {status.invoice ? (
              <Voucher inv={status.invoice} onPrint={() => void printFiscalTicket(status.invoice!)} />
            ) : (
              <div className="space-y-3 text-sm">
                <p className="text-neutral-700">
                  Se emite una <strong>Factura C</strong> por <strong>{formatCurrency(total)}</strong>. Una vez emitida no
                  se puede borrar ni editar: se anula con una nota de crédito.
                </p>
                <div>
                  <span className="mb-1 block font-semibold text-neutral-700">Cliente</span>
                  <div className="flex gap-2">
                    {[
                      { v: DOC_CONSUMIDOR_FINAL, l: "Consumidor final" },
                      { v: DOC_DNI, l: "Con DNI" },
                    ].map((o) => (
                      <button
                        key={o.v}
                        type="button"
                        onClick={() => setDocType(o.v)}
                        className={
                          "rounded-lg border px-3 py-1.5 font-medium " +
                          (docType === o.v
                            ? "border-brand-600 bg-brand-50 text-brand-700"
                            : "border-neutral-300 text-neutral-600 hover:bg-neutral-50")
                        }
                      >
                        {o.l}
                      </button>
                    ))}
                  </div>
                </div>
                {docType === DOC_DNI && (
                  <input
                    value={dni}
                    onChange={(e) => setDni(e.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    maxLength={8}
                    placeholder="DNI del cliente"
                    className="w-full rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-500 focus:outline-none"
                  />
                )}
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  placeholder="Nombre del cliente (opcional)"
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 focus:border-brand-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={issue}
                  disabled={busy || (docType === DOC_DNI && dni.length < 7)}
                  className="w-full rounded-lg bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  {busy ? "Pidiendo el CAE a ARCA..." : "Emitir factura"}
                </button>
                <p className="text-xs text-neutral-500">
                  Los datos fiscales y el entorno (pruebas / producción) se configuran en{" "}
                  <Link href="/admin/factura-electronica" className="font-semibold text-brand-700 hover:underline">
                    Factura electrónica
                  </Link>
                  .
                </p>
              </div>
            )}

            {status.creditNote && (
              <div>
                <p className="mb-1 text-sm font-semibold text-neutral-700">Anulada con nota de crédito</p>
                <Voucher inv={status.creditNote} onPrint={() => void printFiscalTicket(status.creditNote!)} />
              </div>
            )}

            {status.invoice && !status.creditNote && (
              <div className="border-t border-neutral-200 pt-4">
                {!confirmingCredit ? (
                  <button
                    type="button"
                    onClick={() => setConfirmingCredit(true)}
                    className="rounded-lg border border-red-300 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50"
                  >
                    Anular con nota de crédito
                  </button>
                ) : (
                  <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                    <p>
                      Se emite una nota de crédito por el total ({formatCurrency(status.invoice.total)}) y la factura
                      queda anulada. No se puede deshacer.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={annul}
                        disabled={busy}
                        className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                      >
                        {busy ? "Emitiendo..." : "Sí, anular"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingCredit(false)}
                        disabled={busy}
                        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-700"
                      >
                        No
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
