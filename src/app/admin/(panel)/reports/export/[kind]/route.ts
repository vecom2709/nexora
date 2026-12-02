import { currentQuarter, currentYear, isoToDate, lastDayOfMonth, todayIso } from "@/components/admin/finance/format";
import { fromUrl, intParam, periodParam, yearParam } from "@/components/admin/finance/params";
import { csvResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { exportCorrispettiviCsv, exportForfettarioOverviewCsv, exportOssReportCsv, exportVatSummaryCsv } from "@/server/accounting";
import { DomainError } from "@/server/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** CSV-Exporte der Auswertungen mit denselben Parametern wie die jeweilige Seite. */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }): Promise<Response> {
  return withPermission("finance.export", async () => {
    const { kind } = await params;
    const query = fromUrl(new URL(request.url));
    const year = yearParam(query, currentYear());

    switch (kind) {
      case "oss": {
        const quarter = intParam(query, "quarter", 1, 4) ?? currentQuarter();
        return csvResponse(await exportOssReportCsv(year, quarter), `oss-${year}-Q${quarter}.csv`);
      }
      case "corrispettivi": {
        const today = todayIso();
        const period = periodParam(query, { from: `${today.slice(0, 8)}01`, to: lastDayOfMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7))) });
        if (period.invalid) throw new DomainError("invalid_period", "Ungueltiger Zeitraum");
        return csvResponse(await exportCorrispettiviCsv(isoToDate(period.from), isoToDate(period.to)), `corrispettivi-${period.from}_${period.to}.csv`);
      }
      case "iva":
        return csvResponse(await exportVatSummaryCsv(isoToDate(`${year}-01-01`), isoToDate(`${year}-12-31`)), `iva-${year}.csv`);
      case "forfettario":
        return csvResponse(await exportForfettarioOverviewCsv(year), `forfettario-${year}.csv`);
      default:
        throw new DomainError("not_found", "Unbekannte Auswertung");
    }
  });
}
