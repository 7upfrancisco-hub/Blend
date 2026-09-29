import { jsPDF } from "jspdf";
import { formatCurrency } from "@/types";
import {
  type InvoiceDTO,
  INVOICE_PAYMENT_METHOD_LABELS,
  fmtDay,
  invoiceNumberLabel,
  periodLabel,
} from "@/lib/billing-shared";

// Comprobante en PDF de una factura de Blend a un local (Fase 33). Mismo
// estilo que pdf-report.ts (navy, helvetica), pero en A4 vertical. Es un
// resumen de cuenta, NO una factura fiscal — lo aclara el propio pie.
// Solo corre en el navegador.

const NAVY: [number, number, number] = [30, 41, 59];
const BRAND: [number, number, number] = [179, 41, 27];
const MUTED: [number, number, number] = [113, 113, 122];
const LINE: [number, number, number] = [228, 225, 220];
const GREEN: [number, number, number] = [21, 128, 61];

// jsPDF con helvetica no tiene el espacio fino que usa Intl en "$ 1.000".
function money(n: number): string {
  return formatCurrency(n).replace(/\s/g, " ");
}

export function downloadInvoicePdf(inv: InvoiceDTO, paymentInfo?: string | null): void {
  if (typeof window === "undefined") return;

  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const M = 48;
  const right = pageW - M;

  // Encabezado
  doc.setFont("helvetica", "bold");
  doc.setFontSize(26);
  doc.setTextColor(...NAVY);
  doc.text("Blend", M, 70);
  doc.setFillColor(...BRAND);
  doc.circle(M + doc.getTextWidth("Blend") + 5, 64, 3, "F");

  doc.setFontSize(13);
  doc.text("Comprobante de servicio", right, 58, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(invoiceNumberLabel(inv.number), right, 74, { align: "right" });

  doc.setDrawColor(...LINE);
  doc.setLineWidth(1);
  doc.line(M, 92, right, 92);

  // Datos
  const label = (text: string, x: number, y: number) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    doc.text(text.toUpperCase(), x, y);
  };
  const value = (text: string, x: number, y: number) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...NAVY);
    doc.text(text, x, y);
  };

  const col2 = pageW / 2 + 10;
  label("Cliente", M, 122);
  value(inv.tenantName, M, 138);
  label("Período facturado", col2, 122);
  value(periodLabel(inv.period), col2, 138);

  label("Fecha de emisión", M, 168);
  value(fmtDay(inv.issuedAt), M, 184);
  label("Vencimiento", col2, 168);
  value(fmtDay(inv.dueAt), col2, 184);

  // Detalle
  const tableTop = 222;
  doc.setFillColor(...NAVY);
  doc.rect(M, tableTop, right - M, 24, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  doc.text("Concepto", M + 10, tableTop + 16);
  doc.text("Cantidad", right - 210, tableTop + 16, { align: "right" });
  doc.text("Precio unit.", right - 110, tableTop + 16, { align: "right" });
  doc.text("Importe", right - 10, tableTop + 16, { align: "right" });

  const rowY = tableTop + 44;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(40, 40, 40);
  doc.text("Pedidos aceptados en el mes", M + 10, rowY);
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(
    inv.tierMinOrders === 0
      ? "Tramo inicial de la escala"
      : `Tramo desde ${inv.tierMinOrders} pedidos`,
    M + 10,
    rowY + 13
  );
  doc.setFontSize(10);
  doc.setTextColor(40, 40, 40);
  doc.text(String(inv.orderCount), right - 210, rowY, { align: "right" });
  doc.text(money(inv.pricePerOrder), right - 110, rowY, { align: "right" });
  doc.text(money(inv.total), right - 10, rowY, { align: "right" });

  doc.setDrawColor(...LINE);
  doc.line(M, rowY + 26, right, rowY + 26);

  // Total
  const totalY = rowY + 58;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...NAVY);
  doc.text("Total", right - 160, totalY, { align: "right" });
  doc.setFontSize(18);
  doc.text(money(inv.total), right - 10, totalY, { align: "right" });

  // Estado
  const statusY = totalY + 40;
  if (inv.status === "PAID") {
    doc.setFillColor(220, 252, 231);
    doc.roundedRect(M, statusY - 16, right - M, 30, 6, 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(...GREEN);
    const how = inv.paymentMethod
      ? ` por ${INVOICE_PAYMENT_METHOD_LABELS[inv.paymentMethod]}`
      : "";
    doc.text(
      `PAGADA el ${inv.paidAt ? fmtDay(inv.paidAt) : "-"}${how}`,
      M + 12,
      statusY + 3
    );
  } else {
    doc.setFillColor(254, 243, 199);
    doc.roundedRect(M, statusY - 16, right - M, 30, 6, 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(146, 64, 14);
    doc.text(`PENDIENTE DE PAGO - vence el ${fmtDay(inv.dueAt)}`, M + 12, statusY + 3);
  }

  // Cómo pagar
  if (inv.status === "PENDING" && paymentInfo?.trim()) {
    const y = statusY + 44;
    label("Cómo pagar", M, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(40, 40, 40);
    doc.text(doc.splitTextToSize(paymentInfo.trim(), right - M), M, y + 16);
  }

  // Pie
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(150, 150, 150);
  doc.text(
    "Resumen de cuenta del servicio Blend. No válido como factura fiscal.",
    M,
    pageH - 32
  );

  doc.save(`blend-${inv.tenantSlug}-${inv.period}.pdf`);
}
