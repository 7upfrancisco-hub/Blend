import { serveMessageFile } from "@/lib/inbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Adjunto de cualquier conversación, para el super-admin.
export async function GET(
  request: Request,
  { params }: { params: { messageId: string } }
) {
  const asDownload = new URL(request.url).searchParams.get("download") === "1";
  return serveMessageFile(params.messageId, null, asDownload);
}
