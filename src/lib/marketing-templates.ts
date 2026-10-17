import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logMarketingAudit } from "@/lib/marketing-audit";
import {
  BODY_MAX,
  NAME_MAX,
  SUBJECT_MAX,
  validateTemplate,
  type TemplateDTO,
} from "@/lib/marketing-campaigns-shared";

// Plantillas de mensaje de Blend Marketing. Solo server. Todo va acotado al `tenantId` de la sesión.

const NAME_MESSAGE = `Poné un nombre a la plantilla (hasta ${NAME_MAX} letras).`;
const GENERIC_MESSAGE = "Revisá el nombre, el canal y el texto de la plantilla.";

export const templateInputSchema = z.strictObject({
  name: z.string().trim().min(1, NAME_MESSAGE).max(NAME_MAX, NAME_MESSAGE),
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  subject: z.string().trim().max(SUBJECT_MAX).nullish(),
  body: z.string().max(BODY_MAX),
});

export type TemplateInput = z.infer<typeof templateInputSchema>;

export function templateValidationMessage(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? "";
  return message === NAME_MESSAGE ? message : GENERIC_MESSAGE;
}

type Row = Prisma.MarketingTemplateGetPayload<object>;

function toDTO(r: Row): TemplateDTO {
  return {
    id: r.id,
    name: r.name,
    channel: r.channel,
    subject: r.subject,
    body: r.body,
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy,
  };
}

export type TemplateResult =
  | { ok: true; template: TemplateDTO }
  | { ok: false; status: number; error: string };

const NAME_TAKEN = "Ya tenés una plantilla con ese nombre.";

function isNameConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

// El asunto solo existe en el email.
function normalize(input: TemplateInput) {
  return {
    name: input.name,
    channel: input.channel,
    subject: input.channel === "EMAIL" ? (input.subject ?? "").trim() || null : null,
    body: input.body,
  };
}

export async function listTemplates(tenantId: string): Promise<TemplateDTO[]> {
  const rows = await prisma.marketingTemplate.findMany({ where: { tenantId }, orderBy: { updatedAt: "desc" } });
  return rows.map(toDTO);
}

export async function createTemplate(
  tenantId: string,
  actor: string | null,
  input: TemplateInput
): Promise<TemplateResult> {
  const data = normalize(input);
  const problem = validateTemplate(data).find((i) => i.level === "error");
  if (problem) return { ok: false, status: 400, error: problem.message };
  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.marketingTemplate.create({
        data: { tenantId, ...data, createdBy: actor, updatedBy: actor },
      });
      await logMarketingAudit(
        { tenantId, actor, action: "template.create", entityType: "template", entityId: created.id, details: { name: created.name, channel: created.channel } },
        tx
      );
      return created;
    });
    return { ok: true, template: toDTO(row) };
  } catch (err) {
    if (isNameConflict(err)) return { ok: false, status: 409, error: NAME_TAKEN };
    throw err;
  }
}

export async function updateTemplate(
  tenantId: string,
  actor: string | null,
  id: string,
  input: TemplateInput
): Promise<TemplateResult> {
  const before = await prisma.marketingTemplate.findFirst({ where: { id, tenantId } });
  if (!before) return { ok: false, status: 404, error: "La plantilla no existe." };
  const data = normalize(input);
  const problem = validateTemplate(data).find((i) => i.level === "error");
  if (problem) return { ok: false, status: 400, error: problem.message };
  try {
    const row = await prisma.$transaction(async (tx) => {
      // Siempre con tenantId: aunque el id sea de otro local, no se toca.
      const res = await tx.marketingTemplate.updateMany({ where: { id, tenantId }, data: { ...data, updatedBy: actor } });
      if (res.count === 0) return null;
      await logMarketingAudit(
        { tenantId, actor, action: "template.update", entityType: "template", entityId: id, details: { before: { name: before.name }, after: { name: data.name } } },
        tx
      );
      return tx.marketingTemplate.findFirst({ where: { id, tenantId } });
    });
    if (!row) return { ok: false, status: 404, error: "La plantilla no existe." };
    return { ok: true, template: toDTO(row) };
  } catch (err) {
    if (isNameConflict(err)) return { ok: false, status: 409, error: NAME_TAKEN };
    throw err;
  }
}

export async function deleteTemplate(
  tenantId: string,
  actor: string | null,
  id: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const before = await prisma.marketingTemplate.findFirst({ where: { id, tenantId } });
  if (!before) return { ok: false, status: 404, error: "La plantilla no existe." };
  // Las campañas guardan su propia copia del texto, así que borrar la plantilla no las afecta.
  await prisma.$transaction(async (tx) => {
    await tx.marketingTemplate.deleteMany({ where: { id, tenantId } });
    await logMarketingAudit(
      { tenantId, actor, action: "template.delete", entityType: "template", entityId: id, details: { name: before.name } },
      tx
    );
  });
  return { ok: true };
}

export async function duplicateTemplate(tenantId: string, actor: string | null, id: string): Promise<TemplateResult> {
  const source = await prisma.marketingTemplate.findFirst({ where: { id, tenantId } });
  if (!source) return { ok: false, status: 404, error: "La plantilla no existe." };
  const taken = new Set(
    (await prisma.marketingTemplate.findMany({ where: { tenantId }, select: { name: true } })).map((t) => t.name)
  );
  const base = source.name.slice(0, NAME_MAX - 10);
  let name = `${base} (copia)`;
  for (let n = 2; taken.has(name) && n < 100; n++) name = `${base} (copia ${n})`;
  const result = await createTemplate(tenantId, actor, {
    name,
    channel: source.channel,
    subject: source.subject,
    body: source.body,
  });
  if (result.ok) {
    await logMarketingAudit({
      tenantId, actor, action: "template.duplicate", entityType: "template", entityId: result.template.id, details: { from: source.id, name },
    });
  }
  return result;
}
