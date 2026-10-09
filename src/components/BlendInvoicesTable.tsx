"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { formatCurrency } from "@/types";
import {
  type InvoiceDTO,
  type InvoicePaymentMethod,
  INVOICE_PAYMENT_METHOD_LABELS,
  fmtDay,
  invoiceNumberLabel,
  isOverdue,
  periodLabel,
} from "@/lib/billing-shared";
import { downloadInvoiceReport } from "@/lib/invoice-pdf";

// Tabla de facturas del super-admin (Fase 33), con las acciones de cobro.
// Se usa en /blend-admin/facturacion (todas, con columna Local) y en la
// ficha de cada local.

function todayAr(): string {
  // en-CA da "YYYY-MM-DD", lo que espera un <input type="date">.
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

export function InvoiceStatusBadge({ inv }: { inv: InvoiceDTO }) {
  if (inv.status === "PAID") {
    return (
      <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">
        Pagada
      </span>
    );
  }
  if (isOverdue(inv)) {
    return (
      <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
        Vencida
      </span>
    );
  }
  return (
    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
      Pendiente
    </span>
  );
}

function PayForm({
  inv,
  onDone,
  onCancel,
}: {
  inv: InvoiceDTO;
  onDone: (updated: InvoiceDTO) => void;
  onCancel: () => void;
}) {
  const [paidAt, setPaidAt] = useState(todayAr());
  const [method, setMethod] = useState<InvoicePaymentMethod>("BANK_TRANSFER");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const updated = await apiFetch<InvoiceDTO>(
        `/api/blend-admin/billing/invoices/${inv.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            action: "pay",
            paidAt,
            paymentMethod: method,
            paymentNote: note.trim() || null,
          }),
        }
      );
      onDone(updated);
    } catch (err) {
      setError((err as ApiError).message);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 bg-neutral-50 px-4 py-3">
      <label className="flex flex-col gap-1 text-xs text-neutral-500">
        Fecha de pago
        <input
          type="date"
          value={paidAt}
          onChange={(e) => setPaidAt(e.target.value)}
          className="rounded-lg border border-neutral-300 px-2 py-1.5 text-sm text-neutral-800"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-neutral-500">
        Medio
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value as InvoicePaymentMethod)}
          className="rounded-lg border border-neutral-300 px-2 py-1.5 text-sm text-neutral-800"
        >
          {Object.entries(INVOICE_PAYMENT_METHOD_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-neutral-500">
        Nota (opcional)
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ej. N° de operación"
          className="rounded-lg border border-neutral-300 px-2 py-1.5 text-sm text-neutral-800"
        />
      </label>
      <button
        type="submit"
        disabled={saving || !paidAt}
        className="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
      >
        {saving ? "Guardando..." : "Confirmar pago"}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="py-1.5 text-sm font-medium text-neutral-500 hover:underline"
      >
        Cancelar
      </button>
      {error && <p className="w-full text-xs text-red-600">{error}</p>}
    </form>
  );
}

export default function BlendInvoicesTable({
  invoices,
  showTenant,
  paymentInfo,
  onChange,
}: {
  invoices: InvoiceDTO[];
  showTenant?: boolean;
  paymentInfo?: string | null;
  onChange: (updated: InvoiceDTO) => void;
}) {
  const [payingId, setPayingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pdfId, setPdfId] = useState<string | null>(null);

  async function downloadPdf(inv: InvoiceDTO) {
    setPdfId(inv.id);
    setError(null);
    try {
      await downloadInvoiceReport(
        inv,
        paymentInfo,
        `/api/blend-admin/billing/invoices/${inv.id}/orders`
      );
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setPdfId(null);
    }
  }
  const [error, setError] = useState<string | null>(null);

  async function act(inv: InvoiceDTO, action: "unpay" | "recalculate") {
    if (
      action === "unpay" &&
      !confirm(`¿Volver a marcar como pendiente la factura ${invoiceNumberLabel(inv.number)}?`)
    ) {
      return;
    }
    setBusyId(inv.id);
    setError(null);
    try {
      onChange(
        await apiFetch<InvoiceDTO>(`/api/blend-admin/billing/invoices/${inv.id}`, {
          method: "PATCH",
          body: JSON.stringify({ action }),
        })
      );
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusyId(null);
    }
  }

  if (invoices.length === 0) {
    return <p className="text-sm text-neutral-400">Todavía no hay facturas.</p>;
  }

  const cols = showTenant ? 7 : 6;

  return (
    <div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-neutral-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 text-neutral-500">
            <tr>
              <th className="px-3 py-2 font-medium">N°</th>
              {showTenant && <th className="px-3 py-2 font-medium">Local</th>}
              <th className="px-3 py-2 font-medium">Período</th>
              <th className="px-3 py-2 font-medium">Pedidos / plan</th>
              <th className="px-3 py-2 font-medium">Total</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {invoices.map((inv) => (
              <Fragment key={inv.id}>
                <tr>
                  <td className="px-3 py-2 font-mono text-xs text-neutral-500">
                    {String(inv.number).padStart(6, "0")}
                  </td>
                  {showTenant && (
                    <td className="px-3 py-2">
                      <Link
                        href={`/blend-admin/tenants/${inv.tenantId}`}
                        className="font-medium text-neutral-900 hover:underline"
                      >
                        {inv.tenantName}
                      </Link>
                    </td>
                  )}
                  <td className="px-3 py-2 text-neutral-700">{periodLabel(inv.period)}</td>
                  <td className="px-3 py-2 text-neutral-600">
                    {inv.orderCount} pedidos
                    <span className="block text-xs font-medium text-navy-700">
                      {inv.planName}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-semibold text-neutral-900">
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
                  <td className="px-3 py-2">
                    <InvoiceStatusBadge inv={inv} />
                    <span className="mt-0.5 block text-xs text-neutral-400">
                      {inv.status === "PAID" && inv.paidAt
                        ? `${fmtDay(inv.paidAt)} · ${
                            inv.paymentMethod
                              ? INVOICE_PAYMENT_METHOD_LABELS[inv.paymentMethod]
                              : ""
                          }`
                        : `Vence ${fmtDay(inv.dueAt)}`}
                    </span>
                    {inv.status === "PAID" && inv.paymentNote && (
                      <span className="block text-xs text-neutral-400">{inv.paymentNote}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs font-semibold">
                      {inv.status === "PENDING" ? (
                        <>
                          <button
                            onClick={() => setPayingId(payingId === inv.id ? null : inv.id)}
                            className="text-green-700 hover:underline"
                          >
                            Marcar pagada
                          </button>
                          <button
                            onClick={() => act(inv, "recalculate")}
                            disabled={busyId === inv.id}
                            title="Vuelve a contar los pedidos con la escala actual"
                            className="text-neutral-500 hover:underline disabled:opacity-50"
                          >
                            {busyId === inv.id ? "..." : "Recalcular"}
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => act(inv, "unpay")}
                          disabled={busyId === inv.id}
                          className="text-neutral-500 hover:underline disabled:opacity-50"
                        >
                          Deshacer pago
                        </button>
                      )}
                      <button
                        onClick={() => downloadPdf(inv)}
                        disabled={pdfId === inv.id}
                        title="Comprobante + detalle de pedidos procesados"
                        className="text-navy-700 hover:underline disabled:opacity-50"
                      >
                        {pdfId === inv.id ? "Generando..." : "PDF"}
                      </button>
                    </div>
                  </td>
                </tr>
                {payingId === inv.id && (
                  <tr>
                    <td colSpan={cols} className="p-0">
                      <PayForm
                        inv={inv}
                        onCancel={() => setPayingId(null)}
                        onDone={(u) => {
                          setPayingId(null);
                          onChange(u);
                        }}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
