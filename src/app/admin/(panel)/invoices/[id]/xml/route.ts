import { downloadResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { getInvoice } from "@/server/accounting";
import { DomainError } from "@/server/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** FatturaPA-XML eines Dokuments als Download. Der SdI-Status bleibt unveraendert. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withPermission("invoices.read", async () => {
    const { id } = await params;
    const invoice = await getInvoice(id);
    if (!invoice) throw new DomainError("invoice_not_found", "Dokument nicht gefunden");
    if (!invoice.fatturapaXml) throw new DomainError("fatturapa_missing", "Kein FatturaPA-XML vorhanden");
    return downloadResponse(invoice.fatturapaXml, {
      filename: invoice.fatturapaFilename ?? `${invoice.fullNumber}.xml`,
      contentType: "application/xml; charset=utf-8",
    });
  });
}
