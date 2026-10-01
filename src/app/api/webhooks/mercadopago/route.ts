import { NextResponse } from "next/server";
import { isMpMock } from "@/lib/payments/mercadopago";
import { handleMercadoPagoWebhook } from "@/lib/payments/mercadopago-webhook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Publico: lo llama Mercado Pago. No esta en el matcher de middleware.ts, asi
// que no pasa por auth.
//
// Legacy: ya no se crean preferencias con esta URL (los pagos van siempre a la
// cuenta del propio local, que notifica a /api/webhooks/mercadopago/<slug>).
// Se mantiene solo para confirmar pagos viejos que quedaron en vuelo cuando
// se cobraba con el MP_ACCESS_TOKEN global.
export async function GET() {
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  // En mock, fetchPaymentInfo nunca llega a usar el token (corta antes por
  // el prefijo "MOCK-" del dataId) — cualquier string sirve.
  const accessToken = isMpMock() ? "mock" : process.env.MP_ACCESS_TOKEN;
  if (!accessToken) {
    // No debería pasar en la práctica (nadie pudo haber creado una
    // preferencia con este notification_url sin el token global), pero
    // evita un 500 feo si igual llega una notificación vieja.
    return NextResponse.json({ ignored: true, reason: "sin token global" });
  }
  return handleMercadoPagoWebhook(request, accessToken);
}
