import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantId } from "@/lib/tenant";
import { createProgram, listPrograms, loyaltyGate, programInputSchema } from "@/lib/loyalty";

export const dynamic = "force-dynamic";

// Tope de programas por local: es un freno a un uso desmedido, no una regla de negocio.
const MAX_PROGRAMS = 20;

// Programas de fidelización del local (Fase 35).
export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;
  return NextResponse.json(await listPrograms(tenantId));
}

export async function POST(request: Request) {
  const tenantId = requireTenantId(request);
  const gate = await loyaltyGate(tenantId);
  if (gate) return gate;

  const parsed = programInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  if ((await prisma.loyaltyProgram.count({ where: { tenantId } })) >= MAX_PROGRAMS) {
    return NextResponse.json(
      { error: `Llegaste al máximo de ${MAX_PROGRAMS} programas.` },
      { status: 409 }
    );
  }
  const program = await createProgram(tenantId, parsed.data);
  return NextResponse.json({ id: program.id }, { status: 201 });
}
