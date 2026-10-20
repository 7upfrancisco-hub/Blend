import { NextResponse } from "next/server";
import { processUnsubscribe } from "@/lib/marketing-unsubscribe";

export const dynamic = "force-dynamic";

// Baja de promociones. Es PÚBLICA a propósito (la usa el cliente desde el mail, sin sesión): la
// firma del enlace es lo que la protege. Acepta el POST de un clic que manda el propio programa de
// correo (cabecera List-Unsubscribe-Post) y el de la pantalla de baja. Repetirla no hace nada.
export async function POST(_request: Request, { params }: { params: { token: string } }) {
  const result = await processUnsubscribe(decodeURIComponent(params.token));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, storeName: result.storeName, changed: result.changed });
}

// Un GET no da de baja a nadie (los antivirus y las vistas previas de los mails abren los enlaces
// solos): manda a la pantalla, donde hay que confirmar.
export async function GET(request: Request, { params }: { params: { token: string } }) {
  return NextResponse.redirect(new URL(`/baja/${params.token}`, request.url), 302);
}
