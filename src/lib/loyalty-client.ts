// Identificación del cliente en la carta (Fidelización): se recuerda en el
// navegador para que no tenga que escribir su teléfono y su código cada vez.
// Todo con try/catch: el almacenamiento puede estar bloqueado (modo privado).

export interface LoyaltyIdentity {
  phone: string;
  code: string;
}

const key = (slug: string) => `blend-loyalty-${slug}`;

export function loadLoyaltyIdentity(slug: string): LoyaltyIdentity | null {
  try {
    const raw = localStorage.getItem(key(slug));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LoyaltyIdentity>;
    return typeof v.phone === "string" && typeof v.code === "string"
      ? { phone: v.phone, code: v.code }
      : null;
  } catch {
    return null;
  }
}

export function saveLoyaltyIdentity(slug: string, identity: LoyaltyIdentity): void {
  try {
    localStorage.setItem(key(slug), JSON.stringify(identity));
  } catch {
    /* sin almacenamiento: tendrá que escribirlos de nuevo */
  }
}

export function clearLoyaltyIdentity(slug: string): void {
  try {
    localStorage.removeItem(key(slug));
  } catch {
    /* ignore */
  }
}

// El código que se vio en la pantalla del pedido: queda guardado para completarlo
// solo cuando el cliente abre "Mis beneficios".
export function rememberLoyaltyCode(slug: string, code: string): void {
  try {
    localStorage.setItem(`${key(slug)}-code`, code);
  } catch {
    /* ignore */
  }
}

export function recalledLoyaltyCode(slug: string): string {
  try {
    return localStorage.getItem(`${key(slug)}-code`) ?? "";
  } catch {
    return "";
  }
}
