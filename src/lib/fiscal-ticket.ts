import QRCode from "qrcode";
import { formatCurrency } from "@/types";
import {
  CBTE_LABELS,
  TAX_CONDITION_LABELS,
  formatCuit,
  receiverDocLabel,
  type FiscalInvoiceDTO,
} from "@/lib/fiscal-shared";

// Ticket de una factura o nota de crédito electrónica, para imprimir desde el navegador (ancho de
// papel térmico de 80 mm). Solo cliente: usa window y genera el QR oficial de ARCA acá mismo.

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const dmy = (iso: string) => iso.split("-").reverse().join("/");

export async function buildFiscalTicketHtml(inv: FiscalInvoiceDTO): Promise<string> {
  const label = CBTE_LABELS[inv.cbteTipo] ?? { name: "Comprobante", letter: "" };
  const title = `${label.name.toUpperCase()} ${label.letter}`.trim();
  const code = String(inv.cbteTipo).padStart(3, "0");
  const money = (n: number) => formatCurrency(Math.round(n * 100) / 100);
  const qr = await QRCode.toDataURL(inv.qrUrl, { width: 240, margin: 1, errorCorrectionLevel: "M" });

  const rows = inv.items
    .map(
      (it) =>
        `<tr><td class="q">${it.quantity}×</td><td>${escapeHtml(it.description)}` +
        (it.quantity > 1 ? `<div class="sub">${money(it.unitPrice)} c/u</div>` : "") +
        `</td><td class="p">${money(it.subtotal)}</td></tr>`
    )
    .join("");

  const receiver =
    inv.receiverDocType === 96
      ? `${receiverDocLabel(96)} ${escapeHtml(inv.receiverDocNumber)}${inv.receiverName ? " · " + escapeHtml(inv.receiverName) : ""}`
      : `A CONSUMIDOR FINAL${inv.receiverName ? " · " + escapeHtml(inv.receiverName) : ""}`;

  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<title>${escapeHtml(title)} ${inv.voucherNumber}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: "Courier New", ui-monospace, monospace; font-size: 12px; color: #000; margin: 0; padding: 10px 12px; width: 280px; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 2px; }
  .muted { color: #333; }
  .center { text-align: center; }
  .doc { font-size: 16px; font-weight: bold; text-align: center; margin: 6px 0 0; }
  hr { border: none; border-top: 1px dashed #000; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 2px 0; }
  td.q { width: 28px; }
  td.p { text-align: right; white-space: nowrap; padding-left: 6px; }
  .sub { font-size: 11px; color: #333; padding-left: 2px; }
  .tot { display: flex; justify-content: space-between; }
  .tot.big { font-weight: bold; font-size: 14px; }
  .test { border: 2px solid #000; text-align: center; font-weight: bold; padding: 4px; margin: 6px 0; }
  img.qr { display: block; margin: 6px auto 0; width: 120px; height: 120px; }
</style></head><body>
  <h1>${escapeHtml(inv.emitterName)}</h1>
  <div class="center muted">${escapeHtml(inv.emitterAddress)}</div>
  <div class="center muted">CUIT ${formatCuit(inv.emitterCuit)}</div>
  ${inv.emitterGrossIncome ? `<div class="center muted">Ingresos Brutos: ${escapeHtml(inv.emitterGrossIncome)}</div>` : ""}
  ${inv.emitterActivityStart ? `<div class="center muted">Inicio de actividades: ${dmy(inv.emitterActivityStart)}</div>` : ""}
  <div class="center muted">IVA ${escapeHtml(TAX_CONDITION_LABELS[inv.emitterCondition])}</div>
  <hr>
  <div class="doc">${escapeHtml(title)}</div>
  <div class="center muted">Cód. ${code}</div>
  <div class="center">Nº ${inv.voucherNumber}</div>
  <div class="center muted">Fecha: ${dmy(inv.issuedAt)}</div>
  ${inv.mode === "TEST" ? `<div class="test">COMPROBANTE DE PRUEBA<br>SIN VALOR FISCAL</div>` : ""}
  <hr>
  <div>${receiver}</div>
  <hr>
  <table>${rows}</table>
  <hr>
  <div class="tot big"><span>TOTAL</span><span>${money(inv.total)}</span></div>
  <hr>
  <div class="muted">CAE Nº: ${escapeHtml(inv.cae)}</div>
  <div class="muted">Vto. CAE: ${dmy(inv.caeDueDate)}</div>
  <img class="qr" src="${qr}" alt="QR de ARCA">
  ${inv.mode === "PRODUCTION" ? `<div class="center muted" style="margin-top:4px">Comprobante autorizado</div>` : ""}
  <script>
    window.onload = function () {
      window.print();
      setTimeout(function () { window.close(); }, 200);
    };
  </script>
</body></html>`;
}

// Abre la ventana de impresión del ticket. La ventana se abre ya (dentro del clic) y se llena
// cuando el QR está listo, para que el navegador no la bloquee.
export async function printFiscalTicket(inv: FiscalInvoiceDTO): Promise<void> {
  const w = window.open("", "_blank", "width=360,height=720");
  if (!w) {
    alert("Habilitá las ventanas emergentes para imprimir el ticket.");
    return;
  }
  try {
    const html = await buildFiscalTicketHtml(inv);
    w.document.write(html);
    w.document.close();
  } catch {
    w.close();
    alert("No se pudo armar el ticket. Probá de nuevo.");
  }
}
