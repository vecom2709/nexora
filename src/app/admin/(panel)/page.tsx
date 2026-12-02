import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { AlertTriangle, CircleCheck, Info, OctagonAlert } from "lucide-react";
import { Panel } from "@/components/admin/commerce/list-parts";
import { PairBarChart, SplitBar } from "@/components/admin/dashboard/charts";
import { dateOnly, dateTime, integer, money, percentBp, type AdminLang } from "@/components/admin/dashboard/format";
import { OperationsPanel, QuickLinksPanel, SetupProgressPanel, type QuickLink, type SetupProgressView } from "@/components/admin/dashboard/home-panels";
import { operationsItems } from "@/components/admin/dashboard/home-view";
import { ForecastBadge, Metric, Unavailable, linkClass } from "@/components/admin/dashboard/parts";
import { adminNavForRole, canOpenAdminPath, labelAdminNav } from "@/components/admin/shell/nav-items";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Badge, DataList, StatusBadge } from "@/components/ui";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { can, canAny } from "@/lib/permissions";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { requireBackofficeOrRedirect } from "@/server/auth";
import { getCashflow, type CashflowDetails } from "@/server/cashflow";
import type { SystemStatus } from "@/server/contracts";
import {
  buildRecommendations,
  countPendingPurchaseOrders,
  getAutomationStats,
  getControlState,
  getDashboardMetrics,
  listUnprofitableVariants,
  type Recommendation,
} from "@/server/control";
import { getJobStats, listMissingJobHandlers } from "@/server/jobs";
import { getOperationsOverview, getSetupOverview, type OperationsOverview } from "@/server/ops";
import { stripeMode } from "@/server/payments";
import { getSettings } from "@/server/settings";
import { getStripeAccountOverview } from "@/server/stripe-account";
import { listPurchaseOrders } from "@/server/suppliers";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("dashboard");
  return { title: t("title") };
}

/** Ein Teilbereich darf ausfallen, ohne die ganze Uebersicht mitzureissen. */
async function safe<T>(label: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    unstable_rethrow(error);
    console.error(`[admin] Übersicht: ${label} konnte nicht geladen werden:`, error);
    return null;
  }
}

type SystemView = {
  database: boolean | null;
  jobsPending: number | null;
  jobsDead: number | null;
  missingHandlers: number;
  smtp: string | null;
  telegram: string | null;
  lastBackup: SystemStatus["lastBackup"] | undefined;
};

function systemFromOverview(status: OperationsOverview): SystemView {
  return {
    database: status.database.ok,
    jobsPending: status.jobs.pending,
    jobsDead: status.jobs.dead,
    missingHandlers: status.jobs.missingHandlers.length,
    smtp: status.integrations.smtp,
    telegram: status.integrations.telegram,
    lastBackup: status.lastBackup,
  };
}

/** Rueckfall, wenn der Betriebsueberblick nicht geladen werden konnte: nur die Jobtabelle, Verbindungen unbekannt. */
async function loadJobsOnly(): Promise<SystemView> {
  const jobs = await getJobStats();
  return {
    database: true,
    jobsPending: jobs.byStatus.pending,
    jobsDead: jobs.byStatus.dead,
    missingHandlers: listMissingJobHandlers().length,
    smtp: null,
    telegram: null,
    lastBackup: undefined,
  };
}

const SEVERITY_ICON = { critical: OctagonAlert, warning: AlertTriangle, info: Info } as const;

export default async function AdminDashboardPage() {
  const user = await requireBackofficeOrRedirect({ loginPath: ADMIN_ROUTES.login });
  const lang: AdminLang = await getAdminLocale();
  const t = await getAdminTranslations("dashboard");
  const tc = await getAdminTranslations("common");
  const tControl = await getAdminTranslations("control");
  const tNav = await getAdminTranslations("nav");
  const unknown = tc("status.unknown");
  const notConnected = tc("status.notConnected");
  const fmt = (cents: number | null) => money(cents, lang, unknown);
  const now = new Date();

  const mayReports = canAny(user.role, ["reports.read", "finance.read"]);
  const mayFinance = can(user.role, "finance.read");
  const mayStripe = can(user.role, "stripe.read");
  const mayControl = can(user.role, "control.read");
  const maySystem = can(user.role, "system.read");
  const mayOrders = can(user.role, "orders.read");
  const mayProducts = can(user.role, "products.read");
  const mayPurchaseOrders = can(user.role, "suppliers.read");
  const maySetup = can(user.role, "settings.write");
  const mayStatistics = canOpenAdminPath(user.role, ADMIN_ROUTES.statistics);

  // Bereiche der Rolle (gefilterte Navigation ohne die Startseite selbst): jede Verwaltungsrolle hat so einen Einstieg.
  const quickLinks: QuickLink[] = labelAdminNav(adminNavForRole(user.role), tNav, tc)
    .flatMap((group) => group.items)
    .filter((item) => item.href !== ADMIN_ROUTES.dashboard)
    .map((item) => ({ href: item.href, label: item.label }));

  // Bewusst nacheinander (eine Datenbankverbindung im eingebetteten Betrieb).
  const metrics = mayReports || mayOrders ? await safe("Kennzahlen", () => getDashboardMetrics(now)) : null;
  const cashflow: CashflowDetails | null = mayFinance ? await safe("Cashflow", () => getCashflow()) : null;
  const stripe = mayStripe || mayFinance ? await safe("Stripe", () => getStripeAccountOverview(now)) : null;
  const control = await safe("Control Center", getControlState);
  const pendingPos = mayPurchaseOrders || mayControl ? await safe("offene Lieferantenbestellungen", countPendingPurchaseOrders) : null;
  const automation = mayControl ? await safe("Automatisierung", () => getAutomationStats()) : null;
  const operations = maySystem ? await safe("Betrieb", () => getOperationsOverview(now)) : null;
  const system = operations ? systemFromOverview(operations) : maySystem ? await safe("Systemstatus", loadJobsOnly) : null;
  const setup = maySetup ? await safe("Einrichtung", getSetupOverview) : null;
  const settings = await safe("Einstellungen", getSettings);
  const unprofitable =
    mayProducts && settings ? await safe("unrentable Varianten", () => listUnprofitableVariants(settings.tax.regime === "forfettario" ? 0 : 2200, 50)) : null;
  const waitingPos = mayPurchaseOrders ? await safe("Lieferantenbestellungen", () => listPurchaseOrders({ status: ["pending", "failed"], pageSize: 5 })) : null;
  const mode = stripeMode();

  const recommendations: Recommendation[] = control
    ? buildRecommendations({
        control,
        stripeMode: mode,
        cashflow: cashflow
          ? {
              freeCents: cashflow.freeCents,
              reservesConfigured: cashflow.reserves.configured,
              balanceTakenAt: cashflow.sources.balanceTakenAt,
              stripeBalanceStale: cashflow.stripeBalanceStale,
              bankImportedAt: cashflow.sources.bankImportedAt,
            }
          : null,
        pendingPurchaseOrders: pendingPos ?? 0,
        openDisputes: stripe?.openDisputes.count ?? 0,
        unmatchedPayouts: stripe?.payoutCounts.unmatched ?? 0,
        lossProducts: mayReports ? (metrics?.lossProducts.length ?? 0) : 0,
        unprofitableVariants: unprofitable?.length ?? 0,
        ordersWithoutFee: mayReports ? (metrics?.month.ordersWithoutFee ?? 0) : 0,
        deadJobs: system?.jobsDead ?? null,
        missingHandlers: system?.missingHandlers ?? null,
        returnRateBp: mayReports ? (metrics?.returns.rateBp ?? null) : null,
        now,
      })
    : [];

  const series = metrics?.series30d ?? [];

  const tSetup = setup ? await getAdminTranslations("setup") : null;
  const setupView: SetupProgressView | null =
    setup && tSetup
      ? {
          title: tSetup("title"),
          description: tc("home.setupDescription"),
          progress: tSetup("progress", { done: setup.done, total: setup.total }),
          percent: setup.percent,
          progressLabel: tSetup("progressLabel", { percent: setup.percent }),
          ready: setup.ready,
          readyTitle: tSetup("readyTitle"),
          missingTitle: tSetup("missingTitle", { count: setup.missingRequired.length }),
          missing: setup.missingRequired.map((key) => ({ key, label: tSetup.has(`steps.${key}.title`) ? tSetup(`steps.${key}.title`) : key })),
          href: ADMIN_ROUTES.setup,
          linkLabel: tc("home.toSetup"),
        }
      : null;
  const tOps = operations ? await getAdminTranslations("ops") : null;

  return (
    <>
      <AdminPageHeader title={t("title")} description={t("description", { time: dateTime(now, lang) })} />
      <div className="flex flex-col gap-6">
        {setupView && !setupView.ready ? <SetupProgressPanel view={setupView} /> : null}

        {recommendations.length > 0 || control ? (
          <Panel title={t("recommendations.title")} description={t("recommendations.description")}>
            {recommendations.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
                {t("recommendations.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {recommendations.map((r) => {
                  const Icon = SEVERITY_ICON[r.severity];
                  const params = { ...r.params, area: r.params?.area ? tControl(`killSwitches.${String(r.params.area)}`) : "" };
                  return (
                    <li key={`${r.code}-${String(r.params?.area ?? "")}`} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border px-4 py-3">
                      <span className="flex min-w-0 items-start gap-2.5 text-sm">
                        <Icon aria-hidden="true" className={r.severity === "critical" ? "mt-0.5 size-4 shrink-0 text-danger" : r.severity === "warning" ? "mt-0.5 size-4 shrink-0 text-warning" : "mt-0.5 size-4 shrink-0 text-info"} />
                        <span>
                          <span className="sr-only">{t(`recommendations.severity.${r.severity}`)}: </span>
                          {t(`recommendations.codes.${r.code}`, params)}
                        </span>
                      </span>
                      {canOpenAdminPath(user.role, r.href) ? (
                        <Link href={r.href} className={`${linkClass} text-sm`}>
                          {t("recommendations.open")}
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        ) : null}

        {metrics ? (
          <>
            <section aria-label={t("today.title")} className="flex flex-col gap-3">
              <h2 className="text-base font-semibold text-foreground">{t("today.title")}</h2>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <Metric label={t("today.sales")} value={integer(metrics.today.orders, lang)} hint={t("today.created", { count: metrics.ordersCreatedToday })} />
                {mayReports ? (
                  <>
                    <Metric label={t("today.revenue")} value={fmt(metrics.today.revenueGrossCents)} hint={t("today.net", { amount: fmt(metrics.today.revenueNetCents) })} />
                    <Metric
                      label={t("today.contribution")}
                      value={fmt(metrics.today.contributionCents)}
                      tone={metrics.today.contributionCents < 0 ? "danger" : "default"}
                      hint={metrics.today.ordersWithoutFee > 0 ? t("today.feesPending", { count: metrics.today.ordersWithoutFee }) : undefined}
                    />
                  </>
                ) : null}
                <Metric label={t("kpi.activeCustomers")} value={integer(metrics.activeCustomers30d, lang)} hint={t("kpi.activeCustomersHint")} />
              </div>
            </section>

            {mayReports ? (
              <section aria-label={t("month.title")} className="flex flex-col gap-3">
                <h2 className="text-base font-semibold text-foreground">{t("month.title")}</h2>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <Metric label={t("month.revenue")} value={fmt(metrics.month.revenueGrossCents)} hint={t("today.net", { amount: fmt(metrics.month.revenueNetCents) })} />
                  <Metric label={t("month.contribution")} value={fmt(metrics.month.contributionCents)} tone={metrics.month.contributionCents < 0 ? "danger" : "default"} />
                  <Metric
                    label={t("month.operatingResult")}
                    value={metrics.month.operatingResultCents === null ? unknown : fmt(metrics.month.operatingResultCents)}
                    tone={metrics.month.operatingResultCents === null ? "muted" : metrics.month.operatingResultCents < 0 ? "danger" : "default"}
                    hint={metrics.month.operatingResultCents === null ? t("month.operatingResultUnknown") : t("month.operatingResultHint")}
                  />
                  <Metric label={t("month.supplierCosts")} value={fmt(metrics.month.supplierCostsCents)} />
                </div>
              </section>
            ) : null}

            <section aria-label={t("kpi.title")} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Metric label={t("kpi.openDeliveries")} value={integer(metrics.deliveries.openOrders, lang)} hint={t("kpi.awaitingShipment", { count: metrics.deliveries.awaitingShipment })} />
              <Metric label={t("kpi.delivered")} value={integer(metrics.deliveries.deliveredThisMonth, lang)} hint={t("kpi.shipped", { count: metrics.deliveries.shippedThisMonth })} />
              <Metric label={t("kpi.activeProducts")} value={integer(metrics.activeProducts, lang)} />
              <Metric
                label={t("kpi.returnRate")}
                value={percentBp(metrics.returns.rateBp, lang, unknown)}
                tone={metrics.returns.rateBp === null ? "muted" : "default"}
                hint={metrics.returns.rateBp === null ? t("kpi.returnRateUnknown") : t("kpi.returnRateHint", { returns: metrics.returns.requests90d, orders: metrics.returns.paidOrders90d })}
              />
            </section>

            {mayReports ? (
              <Panel title={t("chart.title")} description={t("chart.description")}>
                <PairBarChart
                  title={t("chart.caption")}
                  data={series.map((p) => ({ label: dateOnly(p.key, lang).slice(0, 5), a: p.revenueNetCents, b: p.contributionCents }))}
                  seriesA={t("chart.revenue")}
                  seriesB={t("chart.contribution")}
                  formatValue={(v) => money(v, lang, unknown)}
                  labelHeader={t("chart.day")}
                  tableLabel={t("chart.table")}
                  emptyLabel={t("chart.empty")}
                />
              </Panel>
            ) : null}
          </>
        ) : mayReports || mayOrders ? (
          <Unavailable text={t("unavailable")} />
        ) : null}

        {mayFinance ? (
          <Panel
            title={t("money.title")}
            description={t("money.description")}
            actions={
              <Link href={ADMIN_ROUTES.bank} className={`${linkClass} text-sm`}>
                {t("money.toBank")}
              </Link>
            }
          >
            {cashflow === null ? (
              <Unavailable text={t("unavailable")} />
            ) : (
              <div className="flex flex-col gap-5">
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <Metric
                    label={t("money.stripeAvailable")}
                    value={cashflow.sources.stripe === "not_connected" ? notConnected : fmt(cashflow.availableCents)}
                    tone={cashflow.availableCents === null ? "muted" : "default"}
                    hint={cashflow.sources.balanceTakenAt ? t("money.asOf", { time: dateTime(cashflow.sources.balanceTakenAt, lang) }) : undefined}
                  />
                  <Metric
                    label={t("money.stripePending")}
                    value={cashflow.sources.stripe === "not_connected" ? notConnected : fmt(cashflow.pendingCents)}
                    tone={cashflow.pendingCents === null ? "muted" : "default"}
                  />
                  <Metric
                    label={t("money.expectedPayouts")}
                    value={cashflow.sources.stripe === "not_connected" ? notConnected : fmt(cashflow.forecast.expectedStripeInflowCents)}
                    tone={cashflow.forecast.expectedStripeInflowCents === null ? "muted" : "default"}
                    badge={<ForecastBadge label={tc("status.forecast")} />}
                    hint={t("money.expectedPayoutsHint", { transit: fmt(cashflow.inTransitCents) })}
                  />
                  <Metric
                    label={t("money.bankBalance")}
                    value={fmt(cashflow.inBankCents)}
                    tone={cashflow.inBankCents === null ? "muted" : "default"}
                    hint={cashflow.bankCreditsCents === null ? t("money.noImport") : t("money.bankCredits", { amount: fmt(cashflow.bankCreditsCents) })}
                  />
                </div>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="flex flex-col gap-3">
                    <h3 className="text-sm font-semibold text-foreground">{t("money.reserves")}</h3>
                    <SplitBar
                      label={t("money.reserves")}
                      items={[
                        { label: t("money.taxReserves"), value: cashflow.reserves.taxCents, className: "bg-accent" },
                        { label: t("money.socialReserves"), value: cashflow.reserves.socialCents, className: "bg-info" },
                        { label: t("money.purchaseOrders"), value: cashflow.reserves.purchaseOrdersCents, className: "bg-warning" },
                        { label: t("money.sentAfterBalance"), value: cashflow.reserves.sentAfterBalanceCents, className: "bg-warning" },
                        { label: t("money.refunds"), value: cashflow.reserves.refundCents, className: "bg-subtle" },
                        { label: t("money.chargebacks"), value: cashflow.reserves.chargebackCents, className: "bg-danger" },
                        { label: t("money.fixedCosts"), value: cashflow.reserves.fixedCostsCents, className: "bg-muted-foreground" },
                      ]}
                    />
                    <DataList
                      items={[
                        { label: t("money.taxReserves"), value: cashflow.reserves.sources.tax === "not_set" ? tc("status.notConfigured") : `${fmt(cashflow.reserves.taxCents)} (${tc("status.estimate")})` },
                        { label: t("money.socialReserves"), value: cashflow.reserves.sources.social === "not_set" ? tc("status.notConfigured") : `${fmt(cashflow.reserves.socialCents)} (${tc("status.estimate")})` },
                        { label: t("money.purchaseOrders"), value: fmt(cashflow.reserves.purchaseOrdersCents) },
                        { label: t("money.sentAfterBalance"), value: fmt(cashflow.reserves.sentAfterBalanceCents) },
                        { label: t("money.refunds"), value: fmt(cashflow.reserves.refundCents) },
                        { label: t("money.chargebacks"), value: fmt(cashflow.reserves.chargebackCents) },
                        { label: t("money.fixedCosts"), value: fmt(cashflow.reserves.fixedCostsCents) },
                        { label: t("money.reservesTotal"), value: <strong>{fmt(cashflow.reserves.totalCents)}</strong> },
                      ]}
                    />
                  </div>
                  <div className="flex flex-col gap-3">
                    <h3 className="text-sm font-semibold text-foreground">{t("money.free")}</h3>
                    <p className={cashflow.freeCents === null ? "text-2xl font-semibold text-muted-foreground" : cashflow.freeCents < 0 ? "text-2xl font-semibold text-danger tabular-nums" : "text-2xl font-semibold text-foreground tabular-nums"}>
                      {fmt(cashflow.freeCents)}
                    </p>
                    <p className="text-sm text-muted-foreground">{t("money.freeHint")}</p>
                    {cashflow.unknown.length > 0 ? (
                      <ul className="flex flex-wrap gap-1.5" aria-label={t("money.unknownSources")}>
                        {cashflow.unknown.map((key) => (
                          <li key={key}>
                            <Badge tone="neutral">{t.has(`money.unknown.${key}`) ? t(`money.unknown.${key}`) : key}</Badge>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p className="text-sm text-muted-foreground">{t("money.paidPeriod", { amount: fmt(cashflow.paidCents) })}</p>
                  </div>
                </div>
              </div>
            )}
          </Panel>
        ) : null}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {metrics && mayReports ? (
            <Panel
              title={t("products.topTitle")}
              description={t("products.description")}
              actions={
                mayStatistics ? (
                  <Link href={ADMIN_ROUTES.statistics} className={`${linkClass} text-sm`}>
                    {t("products.toStatistics")}
                  </Link>
                ) : undefined
              }
            >
              {metrics.topProducts.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("products.empty")}</p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {metrics.topProducts.map((p) => (
                    <li key={p.productId ?? p.name} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span className="min-w-0 truncate font-medium text-foreground">{p.name}</span>
                      <span className="shrink-0 text-right tabular-nums">
                        {fmt(p.grossProfitCents)}
                        <span className="block text-xs text-muted-foreground">{t("products.units", { count: p.units })}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          ) : null}
          {metrics && mayReports ? (
            <Panel title={t("products.lossTitle")} description={t("products.lossDescription")}>
              {metrics.lossProducts.length === 0 && (unprofitable?.length ?? 0) === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
                  {t("products.lossEmpty")}
                </p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {metrics.lossProducts.map((p) => (
                    <li key={`sold-${p.productId ?? p.name}`} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span className="min-w-0 truncate font-medium text-foreground">{p.name}</span>
                      <span className="shrink-0 text-danger tabular-nums">{fmt(p.grossProfitCents)}</span>
                    </li>
                  ))}
                  {(unprofitable ?? []).slice(0, 5).map((v) => (
                    <li key={`variant-${v.variantId}`} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      {mayProducts ? (
                        <Link href={`${ADMIN_ROUTES.products}/${v.productId}`} className={`${linkClass} min-w-0 truncate`}>
                          {v.productName} <span className="font-mono text-xs text-muted-foreground">{v.sku}</span>
                        </Link>
                      ) : (
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {v.productName} <span className="font-mono text-xs text-muted-foreground">{v.sku}</span>
                        </span>
                      )}
                      <span className="shrink-0 text-right text-xs text-danger tabular-nums">{t("products.priceBelowCost", { price: fmt(v.netPriceCents), cost: fmt(v.costCents) })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          ) : null}

          {waitingPos ? (
            <Panel
              title={t("purchaseOrders.title")}
              description={t("purchaseOrders.description")}
              actions={
                <Link href={ADMIN_ROUTES.purchaseOrders} className={`${linkClass} text-sm`}>
                  {t("purchaseOrders.all")}
                </Link>
              }
            >
              {waitingPos.items.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
                  {t("purchaseOrders.empty")}
                </p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {waitingPos.items.map((po) => (
                    <li key={po.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                      <span className="flex min-w-0 flex-col">
                        <Link href={`${ADMIN_ROUTES.purchaseOrders}/${po.id}`} className={`${linkClass} font-mono`}>
                          {po.number}
                        </Link>
                        <span className="text-muted-foreground">
                          {po.supplierName} · {fmt(po.costCents + po.shippingCostCents)}
                        </span>
                        {po.lastError?.startsWith("control:") ? (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {po.lastError
                              .slice("control:".length)
                              .split(",")
                              .map((r) => r.trim())
                              .filter(Boolean)
                              .map((r) => (
                                <Badge key={r} tone="warning">
                                  {tControl.has(`reasons.${r}`) ? tControl(`reasons.${r}`) : r}
                                </Badge>
                              ))}
                          </span>
                        ) : null}
                      </span>
                      <StatusBadge kind="purchaseOrder" status={po.status} />
                    </li>
                  ))}
                </ul>
              )}
              {pendingPos !== null && pendingPos > waitingPos.items.length ? (
                <p className="mt-3 text-sm text-muted-foreground">{t("purchaseOrders.more", { count: pendingPos - waitingPos.items.length })}</p>
              ) : null}
            </Panel>
          ) : null}

          {control || system ? (
            <Panel title={t("system.title")} description={t("system.description")}>
              <DataList
                items={[
                  ...(control
                    ? [
                        { label: t("system.mode"), value: tControl(`mode.${control.mode}`) },
                        {
                          label: t("system.killSwitches"),
                          value:
                            (["purchaseOrders", "sales", "adSpend"] as const).filter((a) => control.killSwitches[a]).map((a) => tControl(`killSwitches.${a}`)).join(", ") || t("system.none"),
                        },
                      ]
                    : []),
                  ...(automation
                    ? [{ label: t("system.automation"), value: t("system.automationValue", { auto: automation.purchaseOrders.autoSent, blocked: automation.purchaseOrders.blocked }) }]
                    : []),
                  {
                    label: t("system.stripe"),
                    value: mode === "live" ? t("system.stripeLive") : mode === "test" ? t("system.stripeTest") : notConnected,
                  },
                  ...(system
                    ? [
                        { label: t("system.database"), value: system.database === null ? unknown : system.database ? t("system.ok") : t("system.error") },
                        { label: t("system.jobs"), value: t("system.jobsValue", { pending: system.jobsPending ?? 0, dead: system.jobsDead ?? 0 }) },
                        { label: t("system.missingHandlers"), value: integer(system.missingHandlers, lang) },
                        { label: t("system.smtp"), value: system.smtp === null ? unknown : system.smtp === "connected" ? tc("status.connected") : system.smtp === "error" ? tc("status.connectionError") : notConnected },
                        {
                          label: t("system.telegram"),
                          value: system.telegram === null ? unknown : system.telegram === "connected" ? tc("status.connected") : system.telegram === "error" ? tc("status.connectionError") : notConnected,
                        },
                        {
                          label: t("system.lastBackup"),
                          value: system.lastBackup === undefined ? unknown : system.lastBackup === null ? t("system.never") : `${dateTime(system.lastBackup.finishedAt, lang)} (${system.lastBackup.status})`,
                        },
                      ]
                    : []),
                ]}
              />
              {mayControl ? (
                <p className="mt-4 text-sm">
                  <Link href={ADMIN_ROUTES.control} className={linkClass}>
                    {t("system.toControl")}
                  </Link>
                </p>
              ) : null}
            </Panel>
          ) : null}
        </div>

        {operations && tOps ? (
          <OperationsPanel
            title={tOps("system.title")}
            description={tc("home.operationsDescription")}
            items={operationsItems(
              operations,
              { ops: (key, values) => tOps(key, values), formatDate: (d) => dateTime(d, lang), formatInt: (n) => integer(n, lang) },
              now,
              { mayBackups: canOpenAdminPath(user.role, ADMIN_ROUTES.backups) },
            )}
            links={[
              { href: ADMIN_ROUTES.system, label: tc("home.toSystem") },
              { href: ADMIN_ROUTES.errors, label: tc("home.toErrors") },
            ]}
          />
        ) : null}

        {setupView && setupView.ready ? <SetupProgressPanel view={setupView} /> : null}

        <QuickLinksPanel title={tc("home.areasTitle")} description={tc("home.areasDescription")} links={quickLinks} />
      </div>
    </>
  );
}
