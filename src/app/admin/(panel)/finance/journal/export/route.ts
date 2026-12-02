import { isoToDate, lastDayOfMonth, todayIso } from "@/components/admin/finance/format";
import { enumParam, fromUrl, periodParam } from "@/components/admin/finance/params";
import { csvResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { LEDGER_TYPES, exportLedgerCsv } from "@/server/accounting";
import { DomainError } from "@/server/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Journal als CSV mit denselben Filtern wie die Journalseite. */
export async function GET(request: Request): Promise<Response> {
  return withPermission("finance.export", async () => {
    const params = fromUrl(new URL(request.url));
    const today = todayIso();
    const period = periodParam(params, { from: `${today.slice(0, 8)}01`, to: lastDayOfMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7))) });
    if (period.invalid) throw new DomainError("invalid_period", "Ungueltiger Zeitraum");
    const type = enumParam(params, "type", LEDGER_TYPES);
    const csv = await exportLedgerCsv(isoToDate(period.from), isoToDate(period.to), type ? [type] : undefined);
    return csvResponse(csv, `journal-${period.from}_${period.to}${type ? `-${type}` : ""}.csv`);
  });
}
