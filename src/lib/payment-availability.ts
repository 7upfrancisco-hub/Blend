// Qué medios de pago puede ofrecer un local. Los tres los confirma el local a
// mano: Efectivo, Transferencia bancaria y Mercado Pago (el cliente transfiere
// al alias del local desde su app de Mercado Pago; Blend no cobra ni se entera
// del pago). Transferencia y Mercado Pago dependen del alias: sin alias cargado
// no hay a dónde transferir, así que no se ofrecen aunque estén prendidos.
export interface PaymentSettingsLike {
  cashEnabled: boolean;
  bankTransferEnabled: boolean;
  mpEnabled: boolean;
  bankAlias: string | null;
}

export interface PaymentAvailability {
  cash: boolean;
  bankTransfer: boolean;
  mp: boolean;
}

export function hasAlias(settings: { bankAlias: string | null } | null): boolean {
  return !!settings?.bankAlias?.trim();
}

export function paymentAvailability(
  settings: PaymentSettingsLike | null
): PaymentAvailability {
  // Sin fila de Settings (no debería pasar en un local dado de alta por el
  // flujo normal): solo efectivo, que no depende de ningún dato.
  if (!settings) return { cash: true, bankTransfer: false, mp: false };
  const alias = hasAlias(settings);
  return {
    cash: settings.cashEnabled,
    bankTransfer: settings.bankTransferEnabled && alias,
    mp: settings.mpEnabled && alias,
  };
}
