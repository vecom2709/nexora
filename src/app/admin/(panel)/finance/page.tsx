import type { Metadata } from "next";
import Link from "next/link";
import { ChartNoAxesCombined } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { NoAccess, pageAccess } from "@/components/admin/finance/access";
import { GRANULARITIES, dashboardQuery } from "@/components/admin/finance/dashboard-params";
import { FINANCE_PATHS, FinancePresets, FinanceTabs } from "@/components/admin/finance/finance-tabs";
import { queryString, todayIso } from "@/components/admin/finance/format";
import { bucketLabelIn, dayIn, moneyIn, rateIn } from "@/components/admin/finance/i18n-format";
import type { SearchParams } from "@/components/admin/finance/params";
import { Amount, DownloadLink, FilterBar, Section } from "@/components/admin/finance/parts";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { BarChart } from "@/components/ui/chart";
import { Stat } from "@/components/ui/data-display";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/layout";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { DASHBOARD_METRICS, getFinanceDashboard } from "@/server/accounting";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("finance");
  return { title: t("dashboard.metaTitle") };
}
export const dynamic = "force-dynamic";

const BASE = FINANCE_PATHS.dashboard;

export default async function FinanceDashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const access = await pageAccess("finance.read");
  if (!access.ok) return <NoAccess />;
  const [t, lang] = await Promise.all([getAdminTranslations("finance"), getAdminLocale()]);
  const params = await searchParams;
  const today = todayIso();
  const query = dashboardQuery(params, today);
  const d = await getFinanceDashboard({ from: query.from, to: query.to, granularity: query.granularity });
  const money = (cents: number) => moneyIn(cents, lang);
  const totals = d.totals;
  const empty = d.entryCount === 0;
  const linkQuery = { from: d.from, to: d.to, view: d.granularity };
  const canExport = access.can("finance.export");

  const reserveHint =
    d.taxReserve.basis === "configured_rate"
      ? t("dashboard.stats.taxReserveConfigured", { rate: rateIn(d.taxReserve.rateBp ?? 0, lang) })
      : d.taxReserve.basis === "forfettario_estimate"
        ? t("dashboard.stats.taxReserveForfettario", { rate: rateIn(d.taxReserve.rateBp ?? 0, lang) })
        : t("dashboard.stats.taxReserveUnknown");

  return (
    <>
      <AdminPageHeader
        title={t("dashboard.title")}
        description={t("dashboard.description")}
        actions={
          canExport ? (
            <div role="group" aria-label={t("dashboard.export")} className="flex flex-wrap gap-2">
              <DownloadLink href={`${FINANCE_PATHS.dashboardExport}${queryString({ ...linkQuery, format: "pdf" })}`}>{t("dashboard.exportPdf")}</DownloadLink>
              <DownloadLink href={`${FINANCE_PATHS.dashboardExport}${queryString({ ...linkQuery, format: "xlsx" })}`}>{t("dashboard.exportXlsx")}</DownloadLink>
              <DownloadLink href={`${FINANCE_PATHS.dashboardExport}${queryString({ ...linkQuery, format: "csv" })}`}>{t("dashboard.exportCsv")}</DownloadLink>
            </div>
          ) : undefined
        }
      />
      <FinanceTabs active="dashboard" can={access.can} />

      <FinancePresets base={BASE} today={today} active={d} extra={{ view: d.granularity }} />
      <FilterBar action={BASE} label={t("filter.label")} submitLabel={t("filter.apply")} resetLabel={t("filter.reset")} resetHref={BASE}>
        <Field label={t("filter.from")}>
          <Input type="date" name="from" defaultValue={d.from} />
        </Field>
        <Field label={t("filter.to")}>
          <Input type="date" name="to" defaultValue={d.to} />
        </Field>
        <Field label={t("filter.granularity")}>
          <Select name="view" defaultValue={d.granularity} options={GRANULARITIES.map((g) => ({ value: g, label: t(`granularity.${g}`) }))} />
        </Field>
      </FilterBar>

      {query.invalid ? (
        <Alert tone="warning" className="mb-6">
          {t("filter.invalidPeriod")}
        </Alert>
      ) : null}
      {!access.can("finance.write") ? <p className="mb-4 text-sm text-muted-foreground">{t("readOnly")}</p> : null}

      {empty ? (
        <EmptyState
          icon={<ChartNoAxesCombined />}
          title={t("dashboard.emptyTitle")}
          description={t("dashboard.emptyDescription", { from: dayIn(d.from, lang), to: dayIn(d.to, lang) })}
          action={
            access.can("expenses.read") ? (
              <Link href={ADMIN_ROUTES.expenses} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {t("dashboard.toExpenses")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label={t("metrics.grossRevenueCents")} value={money(totals.grossRevenueCents)} hint={t("dashboard.stats.grossRevenueHint")} />
            <Stat label={t("metrics.netRevenueCents")} value={money(totals.netRevenueCents)} hint={t("dashboard.stats.netRevenueHint")} />
            <Stat label={t("metrics.outputVatCents")} value={money(totals.outputVatCents)} hint={t("dashboard.stats.outputVatHint")} />
            <Stat label={t("metrics.refundsCents")} value={money(totals.refundsCents)} />
            <Stat label={t("metrics.contributionMarginCents")} value={money(totals.contributionMarginCents)} hint={t("dashboard.stats.contributionHint")} />
            <Stat
              label={t("metrics.operatingResultCents")}
              value={<span className={totals.operatingResultCents < 0 ? "text-danger" : undefined}>{money(totals.operatingResultCents)}</span>}
              hint={t("dashboard.stats.resultHint")}
            />
            <Stat
              label={t("dashboard.stats.taxReserve")}
              value={d.taxReserve.cents === null ? <span className="text-muted-foreground">{t("export.unknown")}</span> : money(d.taxReserve.cents)}
              hint={reserveHint}
            />
            <Stat
              label={t("dashboard.stats.openLiabilities")}
              value={money(d.openLiabilities.cents)}
              hint={t("dashboard.stats.openLiabilitiesHint", { count: d.openLiabilities.count })}
            />
          </div>

          <Alert tone="info" title={t(`regime.${d.regime}`)}>
            {d.costsNetOfVat ? t("dashboard.costBasisNet") : t("dashboard.costBasisGross")} {t("dashboard.disclaimer")}
            {d.lockedPeriods.length > 0 ? <span className="mt-1 block">{t("dashboard.lockedPeriods", { periods: d.lockedPeriods.join(", ") })}</span> : null}
          </Alert>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <BarChart
                title={t("dashboard.chartRevenue")}
                description={`${dayIn(d.from, lang)} – ${dayIn(d.to, lang)}`}
                data={d.buckets.map((b) => ({ label: bucketLabelIn(b.key, lang), value: b.netRevenueCents }))}
                formatValue={money}
                labelHeader={t("dashboard.period")}
                valueHeader={t("metrics.netRevenueCents")}
                tableLabel={t("dashboard.chartTable")}
                emptyLabel={t("dashboard.chartEmpty")}
              />
            </div>
            <div className="rounded-xl border border-border bg-surface p-5 shadow-xs">
              <BarChart
                title={t("dashboard.chartResult")}
                description={t("dashboard.stats.resultHint")}
                data={d.buckets.map((b) => ({ label: bucketLabelIn(b.key, lang), value: b.operatingResultCents }))}
                formatValue={money}
                labelHeader={t("dashboard.period")}
                valueHeader={t("metrics.operatingResultCents")}
                tableLabel={t("dashboard.chartTable")}
                emptyLabel={t("dashboard.chartEmpty")}
              />
            </div>
          </div>

          <Section
            title={t("dashboard.tableTitle")}
            actions={
              <Link href={`${FINANCE_PATHS.journal}${queryString({ from: d.from, to: d.to })}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                {t("nav.journal")}
              </Link>
            }
          >
            <div className="overflow-x-auto">
              <Table label={t("dashboard.tableLabel")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("dashboard.period")}</TableHead>
                    {DASHBOARD_METRICS.map((m) => (
                      <TableHead key={m} align="right">
                        {t(`metrics.${m}`)}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.buckets.map((b) => (
                    <TableRow key={b.key}>
                      <TableHead scope="row" className="whitespace-nowrap normal-case">
                        {bucketLabelIn(b.key, lang)}
                      </TableHead>
                      {DASHBOARD_METRICS.map((m) => (
                        <TableCell key={m} align="right">
                          <Amount cents={b[m]} emphasize={m === "operatingResultCents"} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableHead scope="row">{t("dashboard.total")}</TableHead>
                    {DASHBOARD_METRICS.map((m) => (
                      <TableCell key={m} align="right">
                        <Amount cents={totals[m]} emphasize />
                      </TableCell>
                    ))}
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
          </Section>

          <Section title={t("dashboard.categoriesTitle")} description={t("dashboard.categoriesDescription")}>
            {d.expenseCategories.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">{t("dashboard.noCategories")}</p>
            ) : (
              <Table label={t("dashboard.categoriesTitle")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("dashboard.category")}</TableHead>
                    <TableHead>{t("dashboard.group")}</TableHead>
                    <TableHead align="right">{t("dashboard.amount")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.expenseCategories.map((c) => (
                    <TableRow key={c.category ?? "unknown"}>
                      <TableCell>{c.category ?? <span className="text-muted-foreground">{t("dashboard.categoryUnknown")}</span>}</TableCell>
                      <TableCell>{t(`dashboard.groups.${c.group}`)}</TableCell>
                      <TableCell align="right">
                        <Amount cents={c.cents} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </div>
      )}
    </>
  );
}
