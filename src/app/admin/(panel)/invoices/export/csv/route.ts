import { todayIso } from "@/components/admin/finance/format";
import { invoiceFiltersFrom } from "@/components/admin/finance/invoice-filters";
import { fromUrl } from "@/components/admin/finance/params";
import { csvResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { exportInvoicesCsv } from "@/server/accounting";
import { DomainError } from "@/server/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dokumentenliste als CSV mit denselben Filtern wie die Liste. */
export async function GET(request: Request): Promise<Response> {
  return withPermission(["invoices.read", "finance.export"], async () => {
    const { filter, invalidPeriod } = invoiceFiltersFrom(fromUrl(new URL(request.url)));
    if (invalidPeriod) throw new DomainError("invalid_period", "Startdatum nach Enddatum");
    const csv = await exportInvoicesCsv(filter);
    return csvResponse(csv, `dokumente-${todayIso()}.csv`);
  });
}
