// Piezas compartidas por la pantalla de stock y sus ventanas.

export const fmtQty = (n: number) =>
  n.toLocaleString("es-AR", { maximumFractionDigits: 3 });

export const REASON_LABEL: Record<string, string> = {
  EXPIRED: "Vencido",
  BURNED: "Quemado",
  BROKEN: "Roto",
  WASTED: "Desperdiciado",
  OTHER: "Otro",
};

export type Unit = "G" | "KG" | "ML" | "L" | "UNIT";

// Espejo de UNIT_INFO (src/lib/stock.ts) para el navegador: el servidor es quien
// decide, esto solo sirve para mostrar y para la vista previa de un ajuste.
export const UNIT_FACTOR: Record<Unit, number> = { G: 1, KG: 1000, ML: 1, L: 1000, UNIT: 1 };
export const UNIT_FAMILY: Record<Unit, "MASS" | "VOLUME" | "COUNT"> = {
  G: "MASS",
  KG: "MASS",
  ML: "VOLUME",
  L: "VOLUME",
  UNIT: "COUNT",
};
export const UNIT_NAME: Record<Unit, string> = {
  KG: "Kilos (kg)",
  G: "Gramos (g)",
  L: "Litros (l)",
  ML: "Mililitros (ml)",
  UNIT: "Unidades",
};
export const ALL_UNITS: Unit[] = ["KG", "G", "L", "ML", "UNIT"];

// "1.500,5" / "1500,5" / "1500.5" -> número; vacío o inválido -> null.
export function parseNum(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
}

// Hoy en Argentina, "YYYY-MM-DD" (para el campo de fecha).
export function todayAR(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
}
