import { NextResponse } from "next/server";
import { z } from "zod";
import { updateCatalogItem } from "@/lib/integrations";
import { isIntegrationKey } from "@/lib/integrations-shared";

export const dynamic = "force-dynamic";

const putSchema = z.object({
  name: z.string().trim().min(1, "Poné un nombre.").max(80),
  description: z.string().trim().max(600),
  price: z.number().min(0, "El precio no puede ser negativo.").max(100_000_000),
  visible: z.boolean(),
});

// Edita un ítem del catálogo. El precio rige para las facturas que se generen
// de acá en adelante; las ya emitidas guardan el importe con el que salieron.
export async function PUT(
  request: Request,
  { params }: { params: { key: string } }
) {
  if (!isIntegrationKey(params.key)) {
    return NextResponse.json({ error: "Esa integración no existe." }, { status: 404 });
  }
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  return NextResponse.json(await updateCatalogItem(params.key, parsed.data));
}
