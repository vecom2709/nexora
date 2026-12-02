import { z } from "zod";
import { commerceErrorMessage } from "@/components/admin/commerce/lib/labels";
import { requirePermission } from "@/server/auth";
import { renderInvoicePdf } from "@/server/accounting";
import { DomainError } from "@/server/contracts";
import { adminGetOrder } from "@/server/orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } as const;

function textResponse(status: number, message: string): Response {
  return new Response(message, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

/** Nur ASCII-Buchstaben, Ziffern, Punkt, Binde- und Unterstrich - sicher fuer Content-Disposition. */
function safeFilename(name: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "")
    .slice(0, 150);
  return clean.length > 0 ? clean : "dokument.pdf";
}

/**
 * PDF eines Dokuments (Rechnung, Gutschrift, Zahlungsbeleg) der Bestellung. Der Route Handler liegt
 * ausserhalb des Layout-Schutzes und prueft die Berechtigung selbst; das Dokument muss zur Bestellung gehoeren.
 * Mit ?inline=1 zeigt der Browser das PDF an, sonst wird es heruntergeladen.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; invoiceId: string }> }): Promise<Response> {
  try {
    await requirePermission("orders.read");
    const { id, invoiceId } = await params;
    if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(invoiceId).success) {
      return textResponse(404, commerceErrorMessage("invoice_not_found"));
    }
    const detail = await adminGetOrder(id);
    if (!detail || !detail.invoices.some((invoice) => invoice.id === invoiceId)) {
      return textResponse(404, commerceErrorMessage("invoice_not_found"));
    }
    const { filename, bytes } = await renderInvoicePdf(invoiceId);
    const inline = new URL(request.url).searchParams.get("inline") === "1";
    // Kopie in einen eigenen ArrayBuffer: der Body darf keine Teilansicht eines groesseren Puffers sein.
    const body = new Uint8Array(bytes).buffer;
    return new Response(body, {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeFilename(filename)}"`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError) {
      const status =
        error.code === "unauthenticated" ? 401 : error.code === "forbidden" ? 403 : error.code.endsWith("_not_found") ? 404 : 400;
      return textResponse(status, commerceErrorMessage(error.code));
    }
    console.error("[admin] Dokument-PDF konnte nicht erzeugt werden:", error);
    return textResponse(500, "Das Dokument konnte nicht erzeugt werden. Bitte versuchen Sie es erneut.");
  }
}
