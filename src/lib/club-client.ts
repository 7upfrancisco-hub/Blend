// "Usar en mi próximo pedido" (Club): el Club deja marcado en el navegador qué premio eligió el
// cliente y con qué teléfono y email se identificó; la carta lo recuerda y el checkout lo aplica
// solo cuando ya hay productos en el carrito. Todo con try/catch: el almacenamiento puede estar
// bloqueado (modo privado) y en ese caso el cliente elige el premio en el checkout como siempre.
//
// Esto es solo una comodidad: el descuento lo valida siempre el servidor (/loyalty/validate) con
// teléfono + email, igual que si el cliente eligiera el premio a mano.

export interface PendingClubReward {
  rewardId: string;
  // Texto corto para mostrar ("$ 500 de descuento").
  label: string;
  phone: string;
  email: string;
  at: number;
}

// Pasadas unas horas el marcador se descarta: el cliente ya se olvidó de lo que había elegido.
const MAX_AGE_MS = 3 * 60 * 60 * 1000;

const key = (slug: string) => `blend-club-reward-${slug}`;

export function savePendingClubReward(slug: string, v: Omit<PendingClubReward, "at">): void {
  try {
    localStorage.setItem(key(slug), JSON.stringify({ ...v, at: Date.now() }));
  } catch {
    /* sin almacenamiento: lo elige en el checkout */
  }
}

export function loadPendingClubReward(slug: string): PendingClubReward | null {
  try {
    const raw = localStorage.getItem(key(slug));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PendingClubReward>;
    if (
      typeof v.rewardId !== "string" ||
      typeof v.label !== "string" ||
      typeof v.phone !== "string" ||
      typeof v.email !== "string" ||
      typeof v.at !== "number" ||
      Date.now() - v.at > MAX_AGE_MS
    ) {
      clearPendingClubReward(slug);
      return null;
    }
    return { rewardId: v.rewardId, label: v.label, phone: v.phone, email: v.email, at: v.at };
  } catch {
    return null;
  }
}

export function clearPendingClubReward(slug: string): void {
  try {
    localStorage.removeItem(key(slug));
  } catch {
    /* ignore */
  }
}
