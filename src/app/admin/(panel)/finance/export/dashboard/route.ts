import { dashboardQuery } from "@/components/admin/finance/dashboard-params";
import { todayIso } from "@/components/admin/finance/format";
import { dateTimeIn } from "@/components/admin/finance/i18n-format";
import { enumParam, fromUrl } from "@/components/admin/finance/params";
import { csvResponse, downloadResponse, withPermission } from "@/components/admin/finance/route-helpers";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { DASHBOARD_METRICS, dashboardCsv, dashboardPdf, dashboardXlsx, getFinanceDashboard, type DashboardExportLabels } from "@/server/accounting";
import { audit } from "@/server/auth";
import { DomainError } from "@/server/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FORMATS = ["pdf", "csv", "xlsx"] as const;

/** Finanzuebersicht als PDF, CSV oder Excel (.xlsx) - gleiche Parameter wie die Seite (from, to, view). */
export async function GET(request: Request): Promise<Response> {
  return withPermission("finance.export", async (user) => {
    const params = fromUrl(new URL(request.url));
    const format = enumParam(params, "format", FORMATS);
    if (!format) throw new DomainError("invalid_input", "Unbekanntes Format");
    const query = dashboardQuery(params, todayIso());
    if (query.invalid) throw new DomainError("invalid_period", "Ungueltiger Zeitraum");
    const [t, lang] = await Promise.all([getAdminTranslations("finance"), getAdminLocale()]);
    const d = await getFinanceDashboard({ from: query.from, to: query.to, granularity: query.granularity });
    const labels: DashboardExportLabels = {
      title: t("export.title"),
      period: t("dashboard.period"),
      total: t("dashboard.total"),
      metric: Object.fromEntries(DASHBOARD_METRICS.map((m) => [m, t(`metrics.${m}`)])) as DashboardExportLabels["metric"],
      openLiabilities: t("dashboard.stats.openLiabilities"),
      taxReserve: t("dashboard.stats.taxReserve"),
      unknown: t("export.unknown"),
      estimateNote: t("export.estimateNote"),
      disclaimer: t("dashboard.disclaimer"),
      generatedAt: t("export.generatedAt", { date: dateTimeIn(new Date(), lang) }),
      regime: t(`regime.${d.regime}`),
      lockedPeriods: t("nav.periods"),
    };
    const base = `finanzen-${d.from}_${d.to}-${d.granularity}`;
    await audit({ action: "finance.dashboard.exported", entity: "finance_dashboard", data: { format, from: d.from, to: d.to, granularity: d.granularity }, actor: user });
    if (format === "csv") return csvResponse(dashboardCsv(d, labels), `${base}.csv`);
    if (format === "xlsx") {
      const bytes = dashboardXlsx(d, labels, {
        sheet: t("export.categoriesSheet"),
        category: t("dashboard.category"),
        amount: t("dashboard.amount"),
        none: t("dashboard.categoryUnknown"),
      });
      return downloadResponse(new Uint8Array(bytes).buffer, {
        filename: `${base}.xlsx`,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    }
    const pdf = await dashboardPdf(d, labels);
    return downloadResponse(new Uint8Array(pdf).buffer, { filename: `${base}.pdf`, contentType: "application/pdf" });
  });
}
