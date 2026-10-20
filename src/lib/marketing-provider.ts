import type { ConsentChannel } from "@/lib/marketing-shared";

// Proveedores de envío de Blend Marketing. Solo server.
//
// El núcleo (campañas, destinatarios, cupones, cola, reintentos, bajas) no sabe nada de ningún
// proveedor: solo habla con esta interfaz. Cada canal real (mail, WhatsApp) se enchufa registrando
// un proveedor. HOY NO HAY NINGUNO REGISTRADO en la aplicación: sin proveedor no se puede
// confirmar ni enviar ninguna campaña, y la pantalla lo informa. Los tests registran uno falso.

export interface OutboundMessage {
  to: { email: string | null; phone: string };
  subject: string | null;
  body: string;
  // Igual en cada reintento del mismo mensaje: el proveedor lo usa para no enviarlo dos veces.
  idempotencyKey: string;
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
  return providers.get(channel) ?? null;
}

export function hasProvider(channel: ConsentChannel): boolean {
  return providers.has(channel);
}
