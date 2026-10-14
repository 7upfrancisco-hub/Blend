// Identificación del cliente en la carta (Fidelización): se recuerda en el
// navegador para que no tenga que escribir su teléfono y su email cada vez.
// Todo con try/catch: el almacenamiento puede estar bloqueado (modo privado).

export interface LoyaltyIdentity {
  phone: string;
  email: string;
}

const key = (slug: string) => `blend-loyalty-${slug}`;

export function loadLoyaltyIdentity(slug: string): LoyaltyIdentity | null {
  try {
    const raw = localStorage.getItem(key(slug));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LoyaltyIdentity>;
    return typeof v.phone === "string" && typeof v.email === "string"
      ? { phone: v.phone, email: v.email }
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
