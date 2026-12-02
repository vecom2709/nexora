import { downloadResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { renderInvoicePdf } from "@/server/accounting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PDF eines Dokuments. Mit ?inline=1 zeigt der Browser es an, sonst wird es heruntergeladen. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withPermission("invoices.read", async () => {
    const { id } = await params;
    const { filename, bytes } = await renderInvoicePdf(id);
    const inline = new URL(request.url).searchParams.get("inline") === "1";
    // Kopie in einen eigenen ArrayBuffer: der Body darf keine Teilansicht eines groesseren Puffers sein.
    const body = new Uint8Array(bytes).buffer;
    return downloadResponse(body, { filename, contentType: "application/pdf", inline });
  });
}
