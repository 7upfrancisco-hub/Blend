import { requireTenantId } from "@/lib/tenant";
import { serveMessageFile } from "@/lib/inbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Adjunto de un mensaje de la conversación de este local. Solo el dueño de la
// conversación puede abrirlo (la sesión fija el tenant).
export async function GET(
  request: Request,
  { params }: { params: { messageId: string } }
) {
  const tenantId = requireTenantId(request);
  const asDownload = new URL(request.url).searchParams.get("download") === "1";
  return serveMessageFile(params.messageId, tenantId, asDownload);
}
