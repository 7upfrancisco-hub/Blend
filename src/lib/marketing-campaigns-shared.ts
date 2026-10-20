import { CHANNELS, type ConsentChannel } from "@/lib/marketing-shared";
import type { ExclusionReason, PreviewCustomerDTO } from "@/lib/marketing-segments-shared";

// Plantillas y campañas de Blend Marketing: tipos, reglas de contenido y estados. Puro y sin
// imports de server: la pantalla lo usa para la vista previa instantánea y el servidor lo usa
// para validar con exactamente las mismas reglas.
//
// Los estados posteriores al borrador (programada, enviando, pausada...) solo se alcanzan cuando
// hay un proveedor de envío conectado. Hoy no hay ninguno, así que en la práctica una campaña
// puede estar en BORRADOR o CANCELADA (ver marketing-provider.ts).

export type CampaignGoal = "REACTIVATION" | "SECOND_PURCHASE" | "LOYALTY" | "LAUNCH" | "PROMOTION";
export type CampaignStatus =
  | "DRAFT"
  | "VALIDATING"
  | "SCHEDULED"
  | "SENDING"
  | "FINISHED"
  | "PAUSED"
  | "CANCELLED"
  | "FAILED";
export type OfferType = "NONE" | "PERCENT" | "FIXED";

export const GOAL_LABELS: Record<CampaignGoal, string> = {
  REACTIVATION: "Reactivar clientes que dejaron de comprar",
  SECOND_PURCHASE: "Lograr la segunda compra",
  LOYALTY: "Fidelizar a los mejores clientes",
  LAUNCH: "Lanzar un producto nuevo",
  PROMOTION: "Hacer una promoción",
};
export const GOALS = Object.keys(GOAL_LABELS) as CampaignGoal[];

export const STATUS_LABELS: Record<CampaignStatus, string> = {
  DRAFT: "Borrador",
  VALIDATING: "Validando",
  SCHEDULED: "Programada",
  SENDING: "Enviando",
  FINISHED: "Finalizada",
  PAUSED: "Pausada",
  CANCELLED: "Cancelada",
  FAILED: "Fallida",
};

// Solo se puede editar un borrador: al confirmar, destinatarios y mensaje quedan fijos. Para
// cambiar algo después, se cancela y se duplica.
export const EDITABLE_STATUSES: CampaignStatus[] = ["DRAFT"];
const TRANSITIONS: Partial<Record<CampaignStatus, CampaignStatus[]>> = {
  DRAFT: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["SENDING", "PAUSED", "CANCELLED"],
  SENDING: ["FINISHED", "FAILED", "PAUSED", "CANCELLED"],
  PAUSED: ["SENDING", "CANCELLED"],
};

export function canTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

// Estados en los que todavía quedan mensajes por enviar (o se pueden retomar).
export const ACTIVE_STATUSES: CampaignStatus[] = ["SCHEDULED", "SENDING", "PAUSED"];

export const NAME_MAX = 60;
export const SUBJECT_MAX = 150;
export const BODY_MAX = 1000;
export const OFFER_MAX_DAYS = 90;
export const MAX_EXCLUDED_SEGMENTS = 5;

// --- Variables del mensaje ----------------------------------------------------------------------

export type VariableKey = "nombre" | "local" | "cupon" | "descuento" | "vence" | "enlace";

export interface VariableInfo {
  key: VariableKey;
  description: string;
  // Solo tiene sentido si la campaña tiene una oferta.
  needsOffer: boolean;
}

export const VARIABLES: VariableInfo[] = [
  { key: "nombre", description: "El nombre del cliente", needsOffer: false },
  { key: "local", description: "El nombre de tu local", needsOffer: false },
  { key: "enlace", description: "El link a tu carta, con el identificador de la campaña", needsOffer: false },
  { key: "cupon", description: "El código de descuento personal del cliente", needsOffer: true },
  { key: "descuento", description: "De cuánto es el descuento (por ejemplo 15%)", needsOffer: true },
  { key: "vence", description: "Hasta cuándo se puede usar el descuento", needsOffer: true },
];

const VARIABLE_KEYS = VARIABLES.map((v) => v.key) as string[];

// Todo lo que parezca una variable: {palabra}. Lo demás (llaves sueltas, etc.) se deja como texto.
const VARIABLE_PATTERN = /\{([a-zA-Z_]+)\}/g;

export function usedVariables(text: string): string[] {
  return [...new Set([...text.matchAll(VARIABLE_PATTERN)].map((m) => m[1]))];
}

// Reemplaza solo las variables conocidas que tengan valor. Es texto plano: lo que escriba el
// cliente o el local nunca se interpreta como código ni como HTML.
export function renderTemplate(text: string, values: Partial<Record<VariableKey, string>>): string {
  return text.replace(VARIABLE_PATTERN, (whole, key: string) => {
    const value = VARIABLE_KEYS.includes(key) ? values[key as VariableKey] : undefined;
    return value === undefined ? whole : value;
  });
}

// --- Oferta ---------------------------------------------------------------------------------------

export interface OfferInput {
  offerType: OfferType;
  offerValue: number | null;
  offerMinPurchase: number | null;
  offerValidDays: number | null;
  budgetCap: number | null;
}

function money(n: number): string {
  return "$" + Math.round(n).toLocaleString("es-AR");
}

export function describeOffer(o: Pick<OfferInput, "offerType" | "offerValue">): string | null {
  if (o.offerType === "NONE" || o.offerValue === null) return null;
  return o.offerType === "PERCENT" ? `${o.offerValue}%` : money(o.offerValue);
}

// --- Validación (contenido, oferta, presupuesto) -------------------------------------------------

export type IssueLevel = "error" | "warning" | "info";

export interface Issue {
  level: IssueLevel;
  // Dónde mirar: para que la pantalla lleve al paso correcto.
  area: "content" | "offer" | "audience" | "channel" | "budget" | "schedule";
  message: string;
}

export interface ContentInput extends OfferInput {
  channel: ConsentChannel;
  subject: string | null;
  body: string;
}

export function validateContent(c: ContentInput): Issue[] {
  const issues: Issue[] = [];
  const err = (area: Issue["area"], message: string) => issues.push({ level: "error", area, message });
  const warn = (area: Issue["area"], message: string) => issues.push({ level: "warning", area, message });

  // Mensaje
  const body = c.body.trim();
  if (!body) err("content", "Escribí el mensaje.");
  if (c.body.length > BODY_MAX) err("content", `El mensaje es demasiado largo (máximo ${BODY_MAX} letras).`);
  if (c.channel === "EMAIL") {
    const subject = (c.subject ?? "").trim();
    if (!subject) err("content", "Falta el asunto del email.");
    if (subject.length > SUBJECT_MAX) err("content", `El asunto es demasiado largo (máximo ${SUBJECT_MAX} letras).`);
  }

  // Variables
  const hasOffer = c.offerType !== "NONE";
  const used = usedVariables(`${c.subject ?? ""}\n${c.body}`);
  const unknown = used.filter((v) => !VARIABLE_KEYS.includes(v));
  if (unknown.length > 0) {
    err(
      "content",
      `No existe la variable ${unknown.map((u) => `{${u}}`).join(", ")}. Las que podés usar son: ${VARIABLES.map((v) => `{${v.key}}`).join(", ")}.`
    );
  }
  const needingOffer = VARIABLES.filter((v) => v.needsOffer && used.includes(v.key));
  if (!hasOffer && needingOffer.length > 0) {
    err(
      "content",
      `El mensaje usa ${needingOffer.map((v) => `{${v.key}}`).join(", ")}, pero la campaña no tiene una oferta. Agregá una oferta o sacá esas variables.`
    );
  }
  if (hasOffer && !used.includes("cupon")) {
    warn("content", "La campaña tiene una oferta pero el mensaje no incluye {cupon}: el cliente no tendría cómo usarla.");
  }
  if (body && !used.includes("enlace")) {
    warn("content", "El mensaje no incluye {enlace}: el cliente no tendría cómo llegar a tu carta.");
  }

  // Oferta
  if (hasOffer) {
    if (c.offerValue === null || !Number.isFinite(c.offerValue)) {
      err("offer", "Falta el valor del descuento.");
    } else if (c.offerType === "PERCENT" && (c.offerValue < 1 || c.offerValue > 100 || !Number.isInteger(c.offerValue))) {
      err("offer", "El descuento en porcentaje tiene que ser un número entero entre 1 y 100.");
    } else if (c.offerType === "FIXED" && c.offerValue <= 0) {
      err("offer", "El descuento en pesos tiene que ser mayor a cero.");
    }
    if (c.offerValidDays === null || !Number.isInteger(c.offerValidDays) || c.offerValidDays < 1 || c.offerValidDays > OFFER_MAX_DAYS) {
      err("offer", `Indicá cuántos días se puede usar el descuento (entre 1 y ${OFFER_MAX_DAYS}).`);
    }
    if (c.offerMinPurchase !== null && c.offerMinPurchase < 0) err("offer", "La compra mínima no puede ser negativa.");
  }
  if (c.budgetCap !== null && c.budgetCap <= 0) err("budget", "El presupuesto tiene que ser mayor a cero.");
  if (c.budgetCap !== null && !hasOffer) warn("budget", "Definiste un presupuesto pero la campaña no tiene oferta: no se va a usar.");

  return issues;
}

// --- Vista previa con datos de ejemplo -------------------------------------------------------------

export interface PreviewContext {
  storeName: string;
  // Link a la carta del local, sin parámetros.
  menuUrl: string;
}

// Valores de ejemplo para mostrar el mensaje armado. Son claramente de ejemplo: el cupón no
// existe y el nombre no es de ningún cliente.
export function sampleValues(
  ctx: PreviewContext,
  offer: Pick<OfferInput, "offerType" | "offerValue" | "offerValidDays">,
  now: Date = new Date(),
  campaignId: string | null = null
): Record<VariableKey, string> {
  const validDays = offer.offerValidDays && offer.offerValidDays > 0 ? offer.offerValidDays : 7;
  const expires = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000);
  return {
    nombre: "María",
    local: ctx.storeName,
    cupon: "EJEMPLO-1234",
    descuento: describeOffer(offer) ?? "15%",
    vence: expires.toLocaleDateString("es-AR", {
      timeZone: "America/Argentina/Buenos_Aires",
      day: "numeric",
      month: "long",
    }),
    enlace: `${ctx.menuUrl}?c=${campaignId ?? "ejemplo"}`,
  };
}

// --- Plantillas de partida -----------------------------------------------------------------------------

export interface StarterTemplate {
  key: string;
  name: string;
  description: string;
  channel: ConsentChannel;
  subject: string;
  body: string;
  goal: CampaignGoal;
}

// Textos de ejemplo para arrancar. No se guardan: "Usar como base" copia el texto a una plantilla
// o a una campaña propia.
export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    key: "te-extranamos",
    name: "Te extrañamos",
    description: "Para clientes que hace tiempo no piden.",
    channel: "EMAIL",
    goal: "REACTIVATION",
    subject: "{nombre}, te extrañamos en {local}",
    body: "Hola {nombre}, hace un tiempo que no nos visitás en {local}. Volvé esta semana y usá el código {cupon} para tener {descuento} de descuento hasta el {vence}.\n\nPedí acá: {enlace}",
  },
  {
    key: "segunda-compra",
    name: "Gracias por tu primera compra",
    description: "Para invitar a repetir después del primer pedido.",
    channel: "EMAIL",
    goal: "SECOND_PURCHASE",
    subject: "Gracias por elegirnos, {nombre}",
    body: "Hola {nombre}, gracias por tu primer pedido en {local}. Para tu próxima compra tenés {descuento} de descuento con el código {cupon}, válido hasta el {vence}.\n\nPedí acá: {enlace}",
  },
  {
    key: "promo-semana",
    name: "Promo de la semana",
    description: "Una novedad o promoción para todos los que aceptaron recibir mensajes.",
    channel: "EMAIL",
    goal: "PROMOTION",
    subject: "Esta semana en {local}",
    body: "Hola {nombre}, esta semana en {local} tenemos una promo para vos. Mirá la carta y pedí cuando quieras: {enlace}",
  },
];

// --- DTOs ------------------------------------------------------------------------------------------------

export interface TemplateDTO {
  id: string;
  name: string;
  channel: ConsentChannel;
  subject: string | null;
  body: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface CampaignDTO extends OfferInput {
  id: string;
  name: string;
  goal: CampaignGoal;
  status: CampaignStatus;
  channel: ConsentChannel;
  segmentId: string | null;
  // null con segmentId definido = la audiencia ya no existe.
  segmentName: string | null;
  excludeSegmentIds: string[];
  subject: string | null;
  body: string;
  cancelReason: string | null;
  // Envío programado (null = sale apenas se confirma).
  scheduledAt: string | null;
  frozenAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
}

// Fecha "YYYY-MM-DD" de hoy + N días, en hora de Argentina (para los selectores de fecha de la programación).
export function arDateInDays(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() + days * 86_400_000).toLocaleDateString("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

// "viernes 25 de octubre" para una fecha programada.
export function describeScheduleDay(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export const MAX_SCHEDULE_DAYS_UI = 90;

export interface CampaignsListDTO {
  // Qué canales tienen un proveedor de envío conectado (hoy solo el email, y solo si el entorno lo tiene).
  channels: { EMAIL: boolean; WHATSAPP: boolean };
  context: PreviewContext;
  campaigns: CampaignDTO[];
  templates: TemplateDTO[];
  // Audiencias propias para elegir en el asistente.
  segments: { id: string; name: string; matched: number | null }[];
}

export interface CampaignReviewDTO {
  campaign: CampaignDTO;
  audience: {
    totalCustomers: number;
    // Cumplen los filtros de la audiencia elegida.
    matched: number;
    // Sacados por las audiencias excluidas.
    removedByExclusion: number;
    // Pueden recibir promociones por el canal de la campaña.
    eligible: number;
    reasons: Partial<Record<ExclusionReason, number>>;
    sample: PreviewCustomerDTO[];
    limit: number;
  } | null;
  budget: {
    cap: number | null;
    // Con descuento fijo: cuántos cupones alcanza a cubrir el presupuesto y cuánto costaría que
    // todos los destinatarios lo usen. Con porcentaje no se puede estimar sin saber el pedido.
    couponsCovered: number | null;
    worstCase: number | null;
  };
  issues: Issue[];
  channelConnected: boolean;
  // Hoy siempre false: el envío no existe todavía.
  canSend: boolean;
  sendBlockedReason: string;
}

export function isChannelConnected(channel: ConsentChannel): boolean {
  return CHANNELS.find((c) => c.key === channel.toLowerCase())?.status === "available";
}

// --- Validación de una plantilla -----------------------------------------------------------------------

// Una plantilla no conoce la oferta de la campaña que la va a usar, así que {cupon}, {descuento}
// y {vence} son válidas acá. Solo se revisa el texto y que las variables existan.
export function validateTemplate(t: { channel: ConsentChannel; subject: string | null; body: string }): Issue[] {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ level: "error", area: "content", message });
  if (!t.body.trim()) err("Escribí el mensaje.");
  if (t.body.length > BODY_MAX) err(`El mensaje es demasiado largo (máximo ${BODY_MAX} letras).`);
  if (t.channel === "EMAIL") {
    const subject = (t.subject ?? "").trim();
    if (!subject) err("Falta el asunto del email.");
    if (subject.length > SUBJECT_MAX) err(`El asunto es demasiado largo (máximo ${SUBJECT_MAX} letras).`);
  }
  const unknown = usedVariables(`${t.subject ?? ""}\n${t.body}`).filter((v) => !VARIABLE_KEYS.includes(v));
  if (unknown.length > 0) {
    err(
      `No existe la variable ${unknown.map((u) => `{${u}}`).join(", ")}. Las que podés usar son: ${VARIABLES.map((v) => `{${v.key}}`).join(", ")}.`
    );
  }
  return issues;
}

// --- Resultados de una campaña -------------------------------------------------------------------------

// Todo sale de datos reales. "Enviado" (el proveedor lo aceptó), "entregado" (el proveedor
// confirmó la entrega) y "compró" son cosas distintas y se muestran por separado. No se mide
// apertura ni clic: no hay forma confiable de hacerlo.
export interface CampaignResultsDTO {
  campaignId: string;
  status: CampaignStatus;
  // true = ya se fijaron los destinatarios (al confirmar).
  frozen: boolean;
  recipients: {
    total: number;
    eligible: number;
    excluded: number;
    reasons: Partial<Record<ExclusionReason, number>>;
  };
  messages: {
    queued: number;
    // Aceptados por el proveedor, incluidos los ya entregados.
    sent: number;
    delivered: number;
    failed: number;
    skipped: number;
    skippedReasons: Record<string, number>;
  };
  coupons: { issued: number; redeemed: number };
  orders: {
    // Pedidos entregados con un cupón de esta campaña: las conversiones.
    completed: number;
    // Pedidos con cupón de la campaña que todavía no se entregaron.
    inProgress: number;
  };
  revenue: {
    // Lo que pagaron los clientes en los pedidos entregados (ya con el descuento).
    attributed: number;
    // Descuento otorgado en esos mismos pedidos.
    discountGiven: number;
  };
  // Cómo se atribuye una venta a la campaña.
  attribution: string;
}

export const ATTRIBUTION_NOTE =
  "Una venta se atribuye a la campaña solo si el pedido usó el cupón personal que recibió el cliente y fue entregado. Es venta atribuida, no venta incremental: algunos clientes habrían comprado igual.";
