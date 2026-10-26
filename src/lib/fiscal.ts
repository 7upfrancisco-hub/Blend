import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, type FiscalInvoice, type FiscalProfile } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isIntegrationActive } from "@/lib/integrations";
import { recordAudit, recordAuditSafe, type Actor } from "@/lib/audit";
import {
  ArcaError,
  arDateIso,
  arcaCertificateReady,
  blendRepresentative,
  consultVoucher,
  getAccessTicket,
  getLastAuthorized,
  requestCae,
} from "@/lib/arca";
import {
  CBTE_FACTURA_C,
  DOC_CONSUMIDOR_FINAL,
  DOC_DNI,
  FISCAL_KEY,
  IVA_RECEPTOR_CONSUMIDOR_FINAL,
  buildQrUrl,
  cbteTipoFor,
  formatVoucherNumber,
  isValidCuit,
  normalizeCuit,
  round2,
  type FiscalConfigDTO,
  type FiscalDocKind,
  type FiscalInvoiceDTO,
  type FiscalInvoiceItem,
  type FiscalMode,
  type FiscalProfileDTO,
  type OrderFiscalStatusDTO,
} from "@/lib/fiscal-shared";

// Factura electrónica de ARCA (integración paga "arca"). Solo server.
//
// Blend emite en nombre del local con su propio certificado (el local le delega el servicio
// `wsfe` desde su clave fiscal). Un comprobante con CAE es definitivo: nunca se edita ni se
// borra; si hay que deshacerlo se emite una nota de crédito. Toda consulta va acotada al
// `tenantId` de la sesión.

export type FiscalResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; details?: string[] };

const fail = (status: number, error: string, details?: string[]) =>
  ({ ok: false as const, status, error, details });

// 409 y no 403: el cliente de la API trata cualquier 403 como "local desactivado" y manda al login.
export async function fiscalGate(tenantId: string): Promise<NextResponse | null> {
  if (await isIntegrationActive(tenantId, FISCAL_KEY)) return null;
  return NextResponse.json(
    { error: "La integración de Factura electrónica no está activa en este local." },
    { status: 409 }
  );
}

// --- Perfil fiscal --------------------------------------------------------------

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha tiene que ser AAAA-MM-DD.")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T12:00:00-03:00`)), "La fecha no es válida.");

export const profileInputSchema = z.object({
  cuit: z.string().refine(isValidCuit, "El CUIT no es válido (revisá los 11 dígitos)."),
  legalName: z.string().trim().min(2, "Falta la razón social.").max(120),
  pointOfSale: z.number().int().min(1, "El punto de venta tiene que ser mayor a 0.").max(99998),
  businessAddress: z.string().trim().min(5, "Falta el domicilio comercial.").max(200),
  activityStartDate: dateOnly.nullable().optional(),
  grossIncomeNumber: z.string().trim().max(30).nullable().optional(),
  mode: z.enum(["TEST", "PRODUCTION"]),
});

export type ProfileInput = z.infer<typeof profileInputSchema>;

function toProfileDTO(p: FiscalProfile): FiscalProfileDTO {
  return {
    cuit: p.cuit,
    legalName: p.legalName,
    taxCondition: p.taxCondition,
    pointOfSale: p.pointOfSale,
    businessAddress: p.businessAddress,
    activityStartDate: p.activityStartDate ? arDateIso(p.activityStartDate) : null,
    grossIncomeNumber: p.grossIncomeNumber,
    mode: p.mode,
  };
}

export async function getFiscalConfig(tenantId: string): Promise<FiscalConfigDTO> {
  const profile = await prisma.fiscalProfile.findUnique({ where: { tenantId } });
  const rep = blendRepresentative();
  return {
    profile: profile ? toProfileDTO(profile) : null,
    certificateReady: { TEST: arcaCertificateReady("TEST"), PRODUCTION: arcaCertificateReady("PRODUCTION") },
    blendCuit: rep.cuit,
    blendAlias: rep.alias,
  };
}

export async function saveFiscalProfile(
  tenantId: string,
  input: ProfileInput,
  actor: Actor
): Promise<FiscalResult<FiscalProfileDTO>> {
  if (input.mode === "PRODUCTION" && !arcaCertificateReady("PRODUCTION")) {
    return fail(409, "Blend todavía no tiene cargado el certificado de producción de ARCA.");
  }
  const data = {
    cuit: normalizeCuit(input.cuit),
    legalName: input.legalName,
    pointOfSale: input.pointOfSale,
    businessAddress: input.businessAddress,
    activityStartDate: input.activityStartDate ? new Date(`${input.activityStartDate}T12:00:00-03:00`) : null,
    grossIncomeNumber: input.grossIncomeNumber || null,
    mode: input.mode,
  };
  const saved = await prisma.$transaction(async (tx) => {
    const before = await tx.fiscalProfile.findUnique({ where: { tenantId } });
    const row = await tx.fiscalProfile.upsert({
      where: { tenantId },
      create: { tenantId, taxCondition: "MONOTRIBUTO", ...data },
      update: data,
    });
    await recordAudit(tx, {
      tenantId,
      actor,
      action: "FISCAL_PROFILE_CHANGED",
      entityType: "SETTINGS",
      entityLabel: "Datos fiscales",
      before: before ? toProfileDTO(before) : null,
      after: toProfileDTO(row),
    });
    return row;
  });
  return { ok: true, data: toProfileDTO(saved) };
}

// --- Comprobantes: vistas ---------------------------------------------------------

function itemsOf(json: Prisma.JsonValue): FiscalInvoiceItem[] {
  return Array.isArray(json) ? (json as unknown as FiscalInvoiceItem[]) : [];
}

export function toInvoiceDTO(i: FiscalInvoice): FiscalInvoiceDTO {
  const issuedAt = arDateIso(i.issuedAt);
  return {
    id: i.id,
    orderId: i.orderId,
    kind: i.kind,
    mode: i.mode,
    cbteTipo: i.cbteTipo,
    pointOfSale: i.pointOfSale,
    number: i.number,
    voucherNumber: formatVoucherNumber(i.pointOfSale, i.number),
    emitterCuit: i.emitterCuit,
    emitterName: i.emitterName,
    emitterAddress: i.emitterAddress,
    emitterCondition: i.emitterCondition,
    emitterGrossIncome: i.emitterGrossIncome,
    emitterActivityStart: i.emitterActivityStart ? arDateIso(i.emitterActivityStart) : null,
    receiverDocType: i.receiverDocType,
    receiverDocNumber: i.receiverDocNumber,
    receiverName: i.receiverName,
    total: i.total,
    items: itemsOf(i.items),
    cae: i.cae,
    caeDueDate: arDateIso(i.caeDueDate),
    issuedAt,
    issuedBy: i.issuedBy,
    relatedId: i.relatedId,
    createdAt: i.createdAt.toISOString(),
    qrUrl: buildQrUrl({
      issuedAt,
      cuit: i.emitterCuit,
      pointOfSale: i.pointOfSale,
      cbteTipo: i.cbteTipo,
      number: i.number,
      total: i.total,
      receiverDocType: i.receiverDocType,
      receiverDocNumber: i.receiverDocNumber,
      cae: i.cae,
    }),
  };
}

export async function getOrderFiscal(tenantId: string, orderId: string): Promise<OrderFiscalStatusDTO> {
  const rows = await prisma.fiscalInvoice.findMany({ where: { tenantId, orderId } });
  const invoice = rows.find((r) => r.kind === "INVOICE");
  const creditNote = rows.find((r) => r.kind === "CREDIT_NOTE");
  return {
    invoice: invoice ? toInvoiceDTO(invoice) : null,
    creditNote: creditNote ? toInvoiceDTO(creditNote) : null,
  };
}

export async function getInvoice(tenantId: string, id: string): Promise<FiscalInvoiceDTO | null> {
  const row = await prisma.fiscalInvoice.findFirst({ where: { id, tenantId } });
  return row ? toInvoiceDTO(row) : null;
}

export async function listInvoices(tenantId: string, take = 100): Promise<FiscalInvoiceDTO[]> {
  const rows = await prisma.fiscalInvoice.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take,
  });
  return rows.map(toInvoiceDTO);
}

// --- Emisión ---------------------------------------------------------------------

export const receiverInputSchema = z
  .object({
    docType: z.union([z.literal(DOC_CONSUMIDOR_FINAL), z.literal(DOC_DNI)]).default(DOC_CONSUMIDOR_FINAL),
    docNumber: z.string().trim().optional(),
    name: z.string().trim().max(120).optional(),
  })
  .superRefine((r, ctx) => {
    if (r.docType === DOC_DNI && !/^\d{7,8}$/.test((r.docNumber ?? "").replace(/\D/g, ""))) {
      ctx.addIssue({ code: "custom", path: ["docNumber"], message: "El DNI tiene que tener 7 u 8 dígitos." });
    }
  });

export type ReceiverInput = z.infer<typeof receiverInputSchema>;

interface Receiver {
  docType: number;
  docNumber: string;
  name: string | null;
}

function normalizeReceiver(input: ReceiverInput | undefined): Receiver {
  if (!input || input.docType === DOC_CONSUMIDOR_FINAL) {
    return { docType: DOC_CONSUMIDOR_FINAL, docNumber: "0", name: input?.name || null };
  }
  return { docType: DOC_DNI, docNumber: (input.docNumber ?? "").replace(/\D/g, ""), name: input.name || null };
}

type OrderForInvoice = Prisma.OrderGetPayload<{ include: { items: { include: { options: true } } } }>;

// Líneas del comprobante: un renglón por producto (con sus adicionales sumados), el envío si
// se cobró y una línea de descuentos que hace que todo sume exactamente lo que se cobró.
export function buildInvoiceItems(order: Pick<OrderForInvoice, "items" | "deliveryFee" | "total">): FiscalInvoiceItem[] {
  const lines: FiscalInvoiceItem[] = order.items.map((it) => {
    const optionsPrice = it.options.reduce((s, o) => s + o.price, 0);
    const unitPrice = round2(it.price + optionsPrice);
    const names = it.options.map((o) => o.name).filter(Boolean);
    return {
      description: names.length ? `${it.productName} (${names.join(", ")})` : it.productName,
      quantity: it.quantity,
      unitPrice,
      subtotal: round2(unitPrice * it.quantity),
    };
  });
  if (order.deliveryFee > 0) {
    lines.push({ description: "Envío", quantity: 1, unitPrice: round2(order.deliveryFee), subtotal: round2(order.deliveryFee) });
  }
  const sum = round2(lines.reduce((s, l) => s + l.subtotal, 0));
  const diff = round2(order.total - sum);
  if (diff !== 0) {
    lines.push({ description: diff < 0 ? "Descuentos" : "Ajuste", quantity: 1, unitPrice: diff, subtotal: diff });
  }
  return lines;
}

function lockKey(tenantId: string, mode: FiscalMode, pointOfSale: number, cbteTipo: number): string {
  return `fiscal:${tenantId}:${mode}:${pointOfSale}:${cbteTipo}`;
}

interface PreparedIssue {
  profile: FiscalProfile;
  kind: FiscalDocKind;
  orderId: string;
  orderNumberLabel: string;
  items: FiscalInvoiceItem[];
  total: number;
  receiver: Receiver;
  related: FiscalInvoice | null;
}

function arcaFailure(err: unknown): FiscalResult<never> {
  if (err instanceof ArcaError) {
    const status = err.kind === "CONFIG" || err.kind === "NOT_DELEGATED" ? 409 : err.kind === "NETWORK" ? 504 : 502;
    return fail(status, err.message, err.details);
  }
  throw err;
}

// Pide el CAE y guarda el comprobante. Corre dentro de un candado por punto de venta y tipo:
// ARCA exige numeración correlativa y dos emisiones simultáneas se pisarían.
async function emit(p: PreparedIssue, actor: Actor): Promise<FiscalResult<FiscalInvoiceDTO>> {
  const { profile } = p;
  const mode = profile.mode;
  const cbteTipo = cbteTipoFor(p.kind, profile.taxCondition);
  const key = lockKey(profile.tenantId, mode, profile.pointOfSale, cbteTipo);

  // Si ARCA autoriza pero el guardado falla, estos datos alcanzan para reintentar.
  type Authorized = { number: number; cae: string; caeDueDate: Date; issuedAt: Date };
  const state: { authorized: Authorized | null } = { authorized: null };

  const buildData = (a: Authorized): Prisma.FiscalInvoiceUncheckedCreateInput => ({
    tenantId: profile.tenantId,
    orderId: p.orderId,
    kind: p.kind,
    mode,
    cbteTipo,
    pointOfSale: profile.pointOfSale,
    number: a.number,
    emitterCuit: profile.cuit,
    emitterName: profile.legalName,
    emitterAddress: profile.businessAddress,
    emitterCondition: profile.taxCondition,
    emitterGrossIncome: profile.grossIncomeNumber,
    emitterActivityStart: profile.activityStartDate,
    receiverDocType: p.receiver.docType,
    receiverDocNumber: p.receiver.docNumber,
    receiverName: p.receiver.name,
    total: p.total,
    items: p.items as unknown as Prisma.InputJsonValue,
    cae: a.cae,
    caeDueDate: a.caeDueDate,
    issuedAt: a.issuedAt,
    issuedBy: actor.username,
    relatedId: p.related?.id ?? null,
  });

  try {
    // El token se pide ANTES de abrir la transacción: pedirlo adentro necesitaría una segunda
    // conexión a la base por cada emisión y, con varias a la vez, el pool se traba.
    const ticket = await getAccessTicket(mode);
    const row = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

        // Con el candado tomado: otra emisión del mismo pedido pudo ganarnos de mano.
        const dup = await tx.fiscalInvoice.findFirst({ where: { orderId: p.orderId, kind: p.kind } });
        if (dup) throw new DuplicateIssue();

        const lastArca = await getLastAuthorized(mode, profile.cuit, profile.pointOfSale, cbteTipo, ticket);
        const dbMax =
          (
            await tx.fiscalInvoice.aggregate({
              where: { tenantId: profile.tenantId, mode, pointOfSale: profile.pointOfSale, cbteTipo },
              _max: { number: true },
            })
          )._max.number ?? 0;

        // ARCA tiene comprobantes que Blend no guardó: lo más probable es que una emisión
        // anterior se haya cortado justo después de que ARCA la autorizara. Si el último es
        // idéntico a lo que se está por emitir (mismo día, importe y receptor), se adopta en
        // vez de emitir un duplicado.
        let adopted: Authorized | null = null;
        if (lastArca > dbMax) {
          const remote = await consultVoucher(mode, profile.cuit, profile.pointOfSale, cbteTipo, lastArca, ticket);
          if (
            remote &&
            round2(remote.total) === p.total &&
            remote.receiverDocType === p.receiver.docType &&
            remote.receiverDocNumber === p.receiver.docNumber &&
            arDateIso(remote.date) === arDateIso(new Date())
          ) {
            adopted = { number: lastArca, cae: remote.cae, caeDueDate: remote.caeDueDate, issuedAt: remote.date };
          }
        }

        let authorized: Authorized;
        if (adopted) {
          authorized = adopted;
        } else {
          const number = lastArca + 1;
          const issuedAt = new Date();
          const result = await requestCae(
            mode,
            profile.cuit,
            {
              pointOfSale: profile.pointOfSale,
              cbteTipo,
              number,
              date: issuedAt,
              total: p.total,
              receiverDocType: p.receiver.docType,
              receiverDocNumber: p.receiver.docNumber,
              receiverIvaCondition: IVA_RECEPTOR_CONSUMIDOR_FINAL,
              associated: p.related
                ? {
                    cbteTipo: p.related.cbteTipo,
                    pointOfSale: p.related.pointOfSale,
                    number: p.related.number,
                    cuit: profile.cuit,
                    date: p.related.issuedAt,
                  }
                : undefined,
            },
            ticket
          );
          authorized = { number, cae: result.cae, caeDueDate: result.caeDueDate, issuedAt };
        }
        state.authorized = authorized;
        const number = authorized.number;
        const result = { cae: authorized.cae };

        const created = await tx.fiscalInvoice.create({ data: buildData(authorized) });
        await recordAudit(tx, {
          tenantId: profile.tenantId,
          actor,
          action: p.kind === "INVOICE" ? "INVOICE_ISSUED" : "CREDIT_NOTE_ISSUED",
          entityType: "ORDER",
          entityId: p.orderId,
          entityLabel: p.orderNumberLabel,
          after: {
            voucher: formatVoucherNumber(profile.pointOfSale, number),
            total: p.total,
            cae: result.cae,
            mode,
          },
        });
        return created;
      },
      { maxWait: 15_000, timeout: 90_000 }
    );
    return { ok: true, data: toInvoiceDTO(row) };
  } catch (err) {
    if (err instanceof DuplicateIssue) {
      return fail(409, p.kind === "INVOICE" ? "Este pedido ya tiene factura." : "Esta factura ya tiene nota de crédito.");
    }
    // ARCA ya había autorizado y lo que falló fue guardarlo acá: se reintenta, y si no se logra
    // queda todo en el log del servidor para cargarlo a mano (el comprobante existe en ARCA).
    if (state.authorized) {
      const a: Authorized = state.authorized;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const row = await prisma.fiscalInvoice.create({ data: buildData(a) });
          await recordAuditSafe(prisma, {
            tenantId: profile.tenantId,
            actor,
            action: p.kind === "INVOICE" ? "INVOICE_ISSUED" : "CREDIT_NOTE_ISSUED",
            entityType: "ORDER",
            entityId: p.orderId,
            entityLabel: p.orderNumberLabel,
            after: { voucher: formatVoucherNumber(profile.pointOfSale, a.number), total: p.total, cae: a.cae, mode },
          });
          return { ok: true, data: toInvoiceDTO(row) };
        } catch (retryErr) {
          console.error("Factura electrónica: no se pudo guardar un comprobante autorizado (reintento)", attempt, retryErr);
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      console.error(
        "FACTURA ELECTRÓNICA AUTORIZADA POR ARCA PERO NO GUARDADA — cargar a mano:",
        JSON.stringify({ tenantId: profile.tenantId, orderId: p.orderId, kind: p.kind, mode, cbteTipo, pointOfSale: profile.pointOfSale, ...a })
      );
      return fail(500, "ARCA emitió el comprobante pero no se pudo guardar. Avisá a Blend: los datos quedaron registrados.");
    }
    if (err instanceof ArcaError) return arcaFailure(err);
    throw err;
  }
}

class DuplicateIssue extends Error {}

async function loadContext(tenantId: string): Promise<FiscalResult<FiscalProfile>> {
  const profile = await prisma.fiscalProfile.findUnique({ where: { tenantId } });
  if (!profile) return fail(409, "Primero completá los datos fiscales del local.");
  if (!arcaCertificateReady(profile.mode)) {
    return fail(
      409,
      `Blend todavía no tiene cargado el certificado de ARCA para el entorno de ${
        profile.mode === "PRODUCTION" ? "producción" : "pruebas"
      }.`
    );
  }
  return { ok: true, data: profile };
}

export async function issueInvoice(
  tenantId: string,
  orderId: string,
  receiverInput: ReceiverInput | undefined,
  actor: Actor
): Promise<FiscalResult<FiscalInvoiceDTO>> {
  const ctx = await loadContext(tenantId);
  if (!ctx.ok) return ctx;

  const order = await prisma.order.findFirst({
    where: { id: orderId, tenantId },
    include: { items: { include: { options: true } } },
  });
  if (!order) return fail(404, "El pedido no existe.");
  if (order.status === "CANCELLED") return fail(409, "No se puede facturar un pedido cancelado.");
  if (order.items.length === 0 || order.total <= 0) return fail(409, "El pedido no tiene un importe para facturar.");

  const existing = await prisma.fiscalInvoice.findFirst({ where: { tenantId, orderId, kind: "INVOICE" } });
  if (existing) return fail(409, "Este pedido ya tiene factura.");

  return emit(
    {
      profile: ctx.data,
      kind: "INVOICE",
      orderId,
      orderNumberLabel: `Pedido #${order.number}`,
      items: buildInvoiceItems(order),
      total: round2(order.total),
      receiver: normalizeReceiver(receiverInput),
      related: null,
    },
    actor
  );
}

export async function issueCreditNote(
  tenantId: string,
  orderId: string,
  actor: Actor
): Promise<FiscalResult<FiscalInvoiceDTO>> {
  const ctx = await loadContext(tenantId);
  if (!ctx.ok) return ctx;

  const invoice = await prisma.fiscalInvoice.findFirst({ where: { tenantId, orderId, kind: "INVOICE" } });
  if (!invoice) return fail(404, "Este pedido no tiene una factura para anular.");
  if (invoice.mode !== ctx.data.mode) {
    return fail(409, "La factura se emitió en otro entorno (pruebas / producción) que el configurado ahora.");
  }
  if (invoice.cbteTipo !== CBTE_FACTURA_C) return fail(409, "Solo se pueden anular facturas C.");
  const existing = await prisma.fiscalInvoice.findFirst({ where: { tenantId, orderId, kind: "CREDIT_NOTE" } });
  if (existing) return fail(409, "Esta factura ya tiene nota de crédito.");

  const order = await prisma.order.findFirst({ where: { id: orderId, tenantId }, select: { number: true } });

  // La nota de crédito usa los datos del emisor tal como estaban en la factura.
  const profile: FiscalProfile = {
    ...ctx.data,
    cuit: invoice.emitterCuit,
    legalName: invoice.emitterName,
    businessAddress: invoice.emitterAddress,
    pointOfSale: invoice.pointOfSale,
    grossIncomeNumber: invoice.emitterGrossIncome,
    activityStartDate: invoice.emitterActivityStart,
  };

  return emit(
    {
      profile,
      kind: "CREDIT_NOTE",
      orderId,
      orderNumberLabel: order ? `Pedido #${order.number}` : "Pedido",
      items: itemsOf(invoice.items),
      total: invoice.total,
      receiver: {
        docType: invoice.receiverDocType,
        docNumber: invoice.receiverDocNumber,
        name: invoice.receiverName,
      },
      related: invoice,
    },
    actor
  );
}

// Para el botón "Verificar en ARCA": confirma que el comprobante guardado existe allá.
export async function verifyInvoice(tenantId: string, id: string): Promise<FiscalResult<{ matches: boolean }>> {
  const inv = await prisma.fiscalInvoice.findFirst({ where: { id, tenantId } });
  if (!inv) return fail(404, "El comprobante no existe.");
  try {
    const remote = await consultVoucher(inv.mode, inv.emitterCuit, inv.pointOfSale, inv.cbteTipo, inv.number);
    return { ok: true, data: { matches: !!remote && remote.cae === inv.cae } };
  } catch (err) {
    return arcaFailure(err);
  }
}

// Respuesta HTTP de un resultado de este módulo.
export function fiscalResponse<T>(result: FiscalResult<T>, okStatus = 200): NextResponse {
  if (result.ok) return NextResponse.json(result.data, { status: okStatus });
  return NextResponse.json(
    { error: result.error, ...(result.details?.length ? { details: result.details } : {}) },
    { status: result.status }
  );
}
