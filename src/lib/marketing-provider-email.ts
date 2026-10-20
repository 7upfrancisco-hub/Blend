import type { MarketingProvider, OutboundMessage, SendResult } from "@/lib/marketing-provider";

// Proveedor de email de Blend Marketing, sobre Resend (API REST, sin dependencias). Solo server.
//
// Necesita en el entorno:
//   RESEND_API_KEY   — clave de Resend.
//   MARKETING_FROM   — dirección remitente en un dominio VERIFICADO en Resend (ej. promos@midominio.com).
//                      Sin dominio verificado Resend solo entrega al dueño de la cuenta.
//   MARKETING_REPLY_TO — opcional; a dónde llegan las respuestas.
// Si falta RESEND_API_KEY o MARKETING_FROM no hay proveedor: la campaña no se puede confirmar.
//
// El mail sale como «<Local> vía Blend» <MARKETING_FROM>, lleva SIEMPRE el enlace de baja (en el
// pie y en las cabeceras List-Unsubscribe, que activan el botón «Darse de baja» del programa de
// correo) y usa la clave de idempotencia del mensaje: un reintento nunca lo envía dos veces.

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

export interface EmailProviderOptions {
  apiKey: string;
  from: string;
  replyTo?: string | null;
  // Para las pruebas: reemplaza a fetch.
  fetchImpl?: typeof fetch;
}

// Texto que va entre comillas en el remitente: sin comillas, saltos de línea ni < > que rompan la cabecera.
function safeName(name: string): string {
  return name.replace(/["<>\r\n\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Tu local";
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Texto plano → HTML: escapa todo, respeta los saltos de línea y vuelve clicables los links http(s).
export function renderHtmlBody(text: string): string {
  return escapeHtml(text)
    .replace(/https?:\/\/[^\s<]+/g, (url) => {
      // El punto o la coma finales de una frase no son parte del link.
      const trailing = url.match(/[.,;:!?)]+$/)?.[0] ?? "";
      const clean = trailing ? url.slice(0, -trailing.length) : url;
      return `<a href="${clean}" style="color:#b3291b">${clean}</a>${trailing}`;
    })
    .replace(/\r?\n/g, "<br>");
}

export function buildEmailHtml(message: OutboundMessage): string {
  const store = escapeHtml(safeName(message.fromName));
  return (
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1f2937;max-width:560px;margin:0 auto;padding:16px">` +
    `<div>${renderHtmlBody(message.body)}</div>` +
    `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 12px">` +
    `<p style="font-size:12px;color:#6b7280;margin:0">Recibís este mail porque aceptaste recibir promociones de ${store}. ` +
    `Si no querés recibir más, <a href="${escapeHtml(message.unsubscribeUrl)}" style="color:#6b7280">date de baja acá</a>.</p>` +
    `</div>`
  );
}

export function buildEmailText(message: OutboundMessage): string {
  return (
    `${message.body}\n\n--\nRecibís este mail porque aceptaste recibir promociones de ${safeName(message.fromName)}.\n` +
    `Para no recibir más: ${message.unsubscribeUrl}\n`
  );
}

export function createEmailProvider(options: EmailProviderOptions): MarketingProvider {
  const doFetch = options.fetchImpl ?? fetch;
  return {
    channel: "EMAIL",
    async send(message: OutboundMessage): Promise<SendResult> {
      if (!message.to.email) return { ok: false, retryable: false, errorCode: "no_email" };

      const payload: Record<string, unknown> = {
        from: `${safeName(message.fromName)} vía Blend <${options.from}>`,
        to: [message.to.email],
        subject: message.subject?.trim() || safeName(message.fromName),
        html: buildEmailHtml(message),
        text: buildEmailText(message),
        headers: {
          "List-Unsubscribe": `<${message.unsubscribePostUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      };
      if (options.replyTo) payload.reply_to = options.replyTo;

      let res: Response;
      try {
        res = await doFetch(RESEND_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
            // Resend no envía dos veces con la misma clave (válida 24 h).
            "Idempotency-Key": message.idempotencyKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // Sin conexión o sin respuesta a tiempo: vale la pena reintentar.
        return { ok: false, retryable: true, errorCode: "network" };
      }

      if (res.ok) {
        const body = (await res.json().catch(() => null)) as { id?: string } | null;
        if (body?.id) return { ok: true, providerId: body.id };
        // Aceptó pero sin id: no se puede seguir su entrega. No se reintenta (podría duplicar).
        return { ok: false, retryable: false, errorCode: "no_provider_id" };
      }
      // Límite de tasa o caída del proveedor: reintentar. 401/403 son un problema de configuración
      // (clave o dominio sin verificar) y el resto un pedido inválido (ej. dirección rechazada).
      if (res.status === 429) return { ok: false, retryable: true, errorCode: "rate_limited" };
      if (res.status >= 500) return { ok: false, retryable: true, errorCode: `provider_${res.status}` };
      if (res.status === 401 || res.status === 403) return { ok: false, retryable: false, errorCode: "provider_config" };
      return { ok: false, retryable: false, errorCode: `rejected_${res.status}` };
    },
  };
}

let fromEnv: { key: string; provider: MarketingProvider } | null = null;

// El proveedor de email que corresponde al entorno, o null si falta la clave o el remitente.
export function emailProviderFromEnv(): MarketingProvider | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MARKETING_FROM?.trim();
  if (!apiKey || !from) return null;
  const replyTo = process.env.MARKETING_REPLY_TO?.trim() || null;
  const key = `${apiKey}|${from}|${replyTo}`;
  if (!fromEnv || fromEnv.key !== key) fromEnv = { key, provider: createEmailProvider({ apiKey, from, replyTo }) };
  return fromEnv.provider;
}
