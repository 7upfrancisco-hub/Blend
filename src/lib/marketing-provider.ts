import type { ConsentChannel } from "@/lib/marketing-shared";
import { emailProviderFromEnv } from "@/lib/marketing-provider-email";

// Proveedores de envío de Blend Marketing. Solo server.
//
// El núcleo (campañas, destinatarios, cupones, cola, reintentos, bajas) no sabe nada de ningún
// proveedor: solo habla con esta interfaz. Cada canal real (mail, WhatsApp) se enchufa registrando
// un proveedor. El de email (Resend) se arma solo cuando el entorno tiene RESEND_API_KEY y
// MARKETING_FROM (el remitente, en un dominio verificado). Sin eso no hay proveedor y no se puede
// confirmar ni enviar ninguna campaña: la pantalla lo informa. Los tests registran uno falso.

export interface OutboundMessage {
  to: { email: string | null; phone: string };
  subject: string | null;
  body: string;
  // Igual en cada reintento del mismo mensaje: el proveedor lo usa para no enviarlo dos veces.
  idempotencyKey: string;
  // Nombre del local, para el remitente ("Marbet vía Blend") y el pie del mensaje.
  fromName: string;
  // Enlace personal de baja de ESTE mensaje: todo mail de campaña lo lleva, no es opcional.
  unsubscribeUrl: string;
  // Dirección a la que el programa de correo manda el «Darse de baja» de un clic (RFC 8058).
  unsubscribePostUrl: string;
}

export type SendResult =
  | { ok: true; providerId: string }
  // retryable = vale la pena reintentar (caída, límite de tasa); si no, falla definitivamente.
  | { ok: false; retryable: boolean; errorCode: string };

export interface MarketingProvider {
  channel: ConsentChannel;
  send(message: OutboundMessage): Promise<SendResult>;
}

const providers = new Map<ConsentChannel, MarketingProvider>();

export function registerProvider(provider: MarketingProvider): void {
  providers.set(provider.channel, provider);
}

export function unregisterProvider(channel: ConsentChannel): void {
  providers.delete(channel);
}

export function getProvider(channel: ConsentChannel): MarketingProvider | null {
  const registered = providers.get(channel);
  if (registered) return registered;
  if (channel === "EMAIL") return emailProviderFromEnv();
  return null;
}

export function hasProvider(channel: ConsentChannel): boolean {
  return getProvider(channel) !== null;
}
