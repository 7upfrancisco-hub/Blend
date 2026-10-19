import { NextResponse } from "next/server";
import { getUserName, requireTenantId } from "@/lib/tenant";
import { managerOnly } from "@/lib/route-guard";
import { getActor } from "@/lib/audit";
import { UserError, createUser, createUserSchema, listUsers } from "@/lib/users";

export const dynamic = "force-dynamic";

// Usuarios del local (roles y permisos, etapa 2). Solo gerente.
export async function GET(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;
  const me = getUserName(request);
  const users = await listUsers(requireTenantId(request));
  return NextResponse.json(users.map((u) => ({ ...u, isSelf: u.username === me })));
}

export async function POST(request: Request) {
  const denied = managerOnly(request);
  if (denied) return denied;

  const parsed = createUserSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  try {
    const user = await createUser(requireTenantId(request), parsed.data, getActor(request));
    return NextResponse.json(user, { status: 201 });
  } catch (err) {
    if (err instanceof UserError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
