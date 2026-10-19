import { NextResponse } from "next/server";
import { requireTenantId } from "@/lib/tenant";
import { getActor } from "@/lib/audit";
import { managerOnly } from "@/lib/route-guard";
import { UserError, updateUser, updateUserSchema } from "@/lib/users";

export const dynamic = "force-dynamic";

// Cambiar nombre, rol, estado o contraseña de un usuario del local. No hay DELETE a propósito:
// una cuenta se desactiva, no se borra, para no perder quién hizo cada cosa. Solo gerente.
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const denied = managerOnly(request);
  if (denied) return denied;

  const parsed = updateUserSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  try {
    const user = await updateUser(
      requireTenantId(request),
      params.id,
      getActor(request),
      parsed.data
    );
    return NextResponse.json(user);
  } catch (err) {
    if (err instanceof UserError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
