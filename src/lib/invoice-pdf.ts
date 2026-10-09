import { jsPDF } from "jspdf";
// Import por efecto: parchea jsPDF.prototype.autoTable (mismo criterio que
// pdf-report.ts).
import "jspdf-autotable";
import { formatCurrency } from "@/types";
import { apiFetch } from "@/lib/api-client";
import {
  type BillableOrderDTO,
  type InvoiceDTO,
  INVOICE_PAYMENT_METHOD_LABELS,
  fmtDay,
  invoiceNumberLabel,
  periodLabel,
  planLimitLabel,
} from "@/lib/billing-shared";

// Comprobante + informe en PDF de una factura de Blend a un local (Fase 33).
// Página 1: el comprobante (plan, total, estado, cómo pagar). Después: el
// detalle de los pedidos procesados del mes que se contaron. Mismo estilo que
// pdf-report.ts (navy, helvetica), en A4 vertical. Es un resumen de cuenta,
// NO una factura fiscal (la del monotributo la maneja Blend aparte) — lo
// aclara el propio pie. Solo corre en el navegador.

type AutoTableDoc = jsPDF & {
  autoTable: (options: Record<string, unknown>) => void;
};

const AR_TZ = "America/Argentina/Buenos_Aires";

const NAVY: [number, number, number] = [30, 41, 59];
const BRAND: [number, number, number] = [179, 41, 27];
const MUTED: [number, number, number] = [113, 113, 122];
const LINE: [number, number, number] = [228, 225, 220];
const GREEN: [number, number, number] = [21, 128, 61];

// jsPDF con helvetica no tiene el espacio fino que usa Intl en "$ 1.000".
function money(n: number): string {
  return formatCurrency(n).replace(/\s/g, " ");
}

export function downloadInvoicePdf(
  inv: InvoiceDTO,
  paymentInfo: string | null | undefined,
  orders: BillableOrderDTO[]
): void {
  if (typeof window === "undefined") return;

  const doc = new jsPDF({ unit: "pt", format: "a4" }) as AutoTableDoc;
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
  doc.text("Pedidos del mes", right - 150, tableTop + 16, { align: "right" });
  doc.text("Importe", right - 10, tableTop + 16, { align: "right" });

  const rowY = tableTop + 44;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...NAVY);
  doc.text(`Plan ${inv.planName} - abono mensual`, M + 10, rowY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(planLimitLabel(inv.planMaxOrders), M + 10, rowY + 13);
  doc.setFontSize(10);
  doc.setTextColor(40, 40, 40);
  doc.text(inv.orderCount.toLocaleString("es-AR"), right - 150, rowY, { align: "right" });
  doc.text(money(inv.planAmount), right - 10, rowY, { align: "right" });

  // Integraciones pagas del mes (una fila por cada una)
  let lastRowY = rowY;
  for (const line of inv.lines) {
    lastRowY += 34;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(...NAVY);
    doc.text(line.description, M + 10, lastRowY);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    doc.text("Servicio adicional - mes completo", M + 10, lastRowY + 13);
    doc.setFontSize(10);
    doc.setTextColor(40, 40, 40);
    doc.text(money(line.amount), right - 10, lastRowY, { align: "right" });
  }

  doc.setDrawColor(...LINE);
  doc.line(M, lastRowY + 26, right, lastRowY + 26);

  // Total
  const totalY = lastRowY + 58;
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

  // Detalle de pedidos procesados (desde la página 2)
  doc.addPage();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(...NAVY);
  doc.text("Detalle de pedidos procesados", M, 60);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...MUTED);
  doc.text(
    `${inv.tenantName} - ${periodLabel(inv.period)} - ${orders.length.toLocaleString("es-AR")} pedidos aceptados - Plan ${inv.planName}`,
    M,
    76
  );

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString("es-AR", {
      timeZone: AR_TZ,
      day: "2-digit",
      month: "2-digit",
    });
  const fmtTime = (iso: string) =>
    new Date(iso).toLocaleTimeString("es-AR", {
      timeZone: AR_TZ,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  doc.autoTable({
    head: [
      ["N°", "Fecha", "Hora", "Canal", "Cliente", { content: "Total", styles: { halign: "right" } }],
    ],
    body: orders.map((o) => [
      String(o.number),
      fmtDate(o.createdAt),
      fmtTime(o.createdAt),
      o.orderType === "DELIVERY" ? "Envío" : "Retiro",
      o.customer,
      money(o.total),
    ]),
    startY: 90,
    margin: { top: 48, left: M, right: M, bottom: 48 },
    styles: {
      fontSize: 8.5,
      cellPadding: 4,
      lineColor: LINE,
      lineWidth: 0.5,
      textColor: [40, 40, 40],
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [248, 248, 247] },
    columnStyles: {
      0: { cellWidth: 55 },
      1: { cellWidth: 50 },
      2: { cellWidth: 45 },
      3: { cellWidth: 55 },
      5: { cellWidth: 80, halign: "right" },
    },
  });

  if (orders.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text("No hubo pedidos aceptados en el mes.", M, 130);
  }

  // Pie en todas las páginas
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(150, 150, 150);
    doc.text(
      `Blend - ${invoiceNumberLabel(inv.number)} - Resumen de cuenta del servicio. No válido como factura fiscal.`,
      M,
      pageH - 28
    );
    doc.text(`Página ${p} de ${pages}`, right, pageH - 28, { align: "right" });
  }

  doc.save(`blend-${inv.tenantSlug}-${inv.period}.pdf`);
}

// Trae el detalle de pedidos de la factura y descarga el PDF. `ordersUrl`
// cambia según quién lo pide: el super-admin o el propio local.
export async function downloadInvoiceReport(
  inv: InvoiceDTO,
  paymentInfo: string | null | undefined,
  ordersUrl: string
): Promise<void> {
  const orders = await apiFetch<BillableOrderDTO[]>(ordersUrl);
  downloadInvoicePdf(inv, paymentInfo, orders);
}
