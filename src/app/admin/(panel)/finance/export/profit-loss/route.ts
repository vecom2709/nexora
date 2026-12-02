import { isoToDate, todayIso } from "@/components/admin/finance/format";
import { fromUrl, periodParam } from "@/components/admin/finance/params";
import { csvResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { exportProfitAndLossCsv } from "@/server/accounting";
import { DomainError } from "@/server/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Gewinn- und Verlustuebersicht je Monat als CSV. */
export async function GET(request: Request): Promise<Response> {
  return withPermission("finance.export", async () => {
    const year = todayIso().slice(0, 4);
    const period = periodParam(fromUrl(new URL(request.url)), { from: `${year}-01-01`, to: `${year}-12-31` });
    if (period.invalid) throw new DomainError("invalid_period", "Ungueltiger Zeitraum");
    const csv = await exportProfitAndLossCsv(isoToDate(period.from), isoToDate(period.to));
    return csvResponse(csv, `gewinn-verlust-${period.from}_${period.to}.csv`);
  });
}
