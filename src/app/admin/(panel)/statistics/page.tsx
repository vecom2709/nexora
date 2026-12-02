import type { Metadata } from "next";
import Link from "next/link";
import { Panel } from "@/components/admin/commerce/list-parts";
import { PairBarChart } from "@/components/admin/dashboard/charts";
import { dateOnly, firstParam, integer, money, percentBp, type AdminLang } from "@/components/admin/dashboard/format";
import { FilterLinks, Metric, linkClass } from "@/components/admin/dashboard/parts";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requirePermissionOrRedirect } from "@/server/auth";
import {
  GRANULARITIES,
  getProductPerformance,
  getSalesSeries,
  addDaysToKey,
  businessDayKey,
  startOfNextBusinessDay,
  zonedMidnight,
  type Granularity,
} from "@/server/control";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("statistics");
  return { title: t("title") };
}

/** Zeitraum je Ansicht: 30 Tage, 12 Wochen (ab Montag), 12 Monate, 5 Jahre - jeweils bis einschliesslich heute (Europe/Rome). */
function rangeFor(granularity: Granularity, now: Date): { from: Date; to: Date } {
  const to = startOfNextBusinessDay(now);
  const key = businessDayKey(now);
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const midnight = (k: string) => {
    const [ky = 1970, km = 1, kd = 1] = k.split("-").map(Number);
    return zonedMidnight(ky, km, kd);
  };
  switch (granularity) {
    case "day":
      return { from: midnight(addDaysToKey(key, -29)), to };
    case "week": {
      const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
      return { from: midnight(addDaysToKey(key, -(weekday - 1) - 11 * 7)), to };
    }
    case "month": {
      const total = y * 12 + (m - 1) - 11;
      return { from: zonedMidnight(Math.floor(total / 12), (total % 12) + 1, 1), to };
    }
    case "year":
      return { from: zonedMidnight(y - 4, 1, 1), to };
  }
}

function bucketLabel(key: string, granularity: Granularity, lang: AdminLang): string {
  if (granularity === "day") return dateOnly(key, lang).slice(0, 5);
  if (granularity === "month") {
    const [y, m] = key.split("-");
    return lang === "it" ? `${m}/${y}` : `${m}.${y}`;
  }
  return key;
}

export default async function StatisticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermissionOrRedirect("reports.read", { loginPath: ADMIN_ROUTES.login });
  const lang: AdminLang = await getAdminLocale();
  const t = await getAdminTranslations("statistics");
  const tc = await getAdminTranslations("common");
  const unknown = tc("status.unknown");
  const g = firstParam((await searchParams).view);
  const granularity: Granularity = GRANULARITIES.find((x) => x === g) ?? "day";
  const now = new Date();
  const range = rangeFor(granularity, now);
  const series = await getSalesSeries({ granularity, from: range.from, to: range.to });
  const products = await getProductPerformance({ from: range.from, to: range.to, limit: 50 });
  const fmt = (cents: number) => money(cents, lang, unknown);
  const totals = series.totals;
  const marginBp = totals.revenueNetCents !== 0 ? Math.round((totals.contributionCents * 10_000) / totals.revenueNetCents) : null;

  return (
    <>
      <AdminPageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <FilterLinks
            label={t("viewLabel")}
            items={GRANULARITIES.map((x) => ({ href: x === "day" ? "/admin/statistics" : `/admin/statistics?view=${x}`, label: t(`views.${x}`), active: x === granularity }))}
          />
        }
      />
      <div className="flex flex-col gap-6">
        <section aria-label={t("totals")} className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Metric label={t("orders")} value={integer(totals.orders, lang)} hint={t(`ranges.${granularity}`)} />
          <Metric label={t("revenueGross")} value={fmt(totals.revenueGrossCents)} />
          <Metric label={t("revenueNet")} value={fmt(totals.revenueNetCents)} hint={totals.refundedNetCents > 0 ? t("refunded", { amount: fmt(totals.refundedNetCents) }) : undefined} />
          <Metric
            label={t("contribution")}
            value={fmt(totals.contributionCents)}
            tone={totals.contributionCents < 0 ? "danger" : "default"}
            hint={t("contributionMargin", { margin: percentBp(marginBp, lang, unknown) })}
          />
          <Metric label={t("conversion")} value={t("notMeasurable")} tone="muted" hint={t("conversionHint")} />
        </section>
        {totals.ordersWithoutFee > 0 ? <Alert tone="info">{t("feesPending", { count: totals.ordersWithoutFee })}</Alert> : null}

        <Panel title={t("chartTitle")} description={t("contributionDefinition")}>
          <PairBarChart
            title={t(`chart.${granularity}`)}
            data={series.points.map((p) => ({ label: bucketLabel(p.key, granularity, lang), a: p.revenueNetCents, b: p.contributionCents }))}
            seriesA={t("revenueNet")}
            seriesB={t("contribution")}
            formatValue={fmt}
            labelHeader={t(`bucket.${granularity}`)}
            tableLabel={t("table")}
            emptyLabel={t("empty")}
          />
        </Panel>

        <Panel title={t("products.title")} description={t("products.description")} flush>
          <Table label={t("products.title")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("products.name")}</TableHead>
                <TableHead align="right">{t("products.units")}</TableHead>
                <TableHead align="right">{t("products.orders")}</TableHead>
                <TableHead align="right">{t("products.revenue")}</TableHead>
                <TableHead align="right">{t("products.cogs")}</TableHead>
                <TableHead align="right">{t("products.grossProfit")}</TableHead>
                <TableHead align="right">{t("products.margin")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.length === 0 ? (
                <TableEmpty colSpan={7}>{t("products.empty")}</TableEmpty>
              ) : (
                products.map((p) => (
                  <TableRow key={p.productId ?? p.name}>
                    <TableCell>
                      {p.productId ? (
                        <Link href={`${ADMIN_ROUTES.products}/${p.productId}`} className={linkClass}>
                          {p.name}
                        </Link>
                      ) : (
                        p.name
                      )}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {integer(p.units, lang)}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {integer(p.orders, lang)}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {fmt(p.revenueNetCents)}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {fmt(p.cogsCents)}
                    </TableCell>
                    <TableCell align="right" className={p.grossProfitCents < 0 ? "text-danger tabular-nums" : "tabular-nums"}>
                      {fmt(p.grossProfitCents)}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {percentBp(p.marginBp, lang, unknown)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Panel>
      </div>
    </>
  );
}
