import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, MailCheck } from "lucide-react";
import { AbandonedCartForm, CopyButton } from "@/components/admin/marketing/forms";
import { MarketingTabs, Section, marketingFormat, pageMarketing } from "@/components/admin/marketing/page-parts";
import { ProductTable } from "@/components/admin/marketing/product-table";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, EmptyState, Stat, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { buildMerchantFeed, feedUrl, getAbandonedCartStats, getConsentStats, getMarketingPerformance, MAX_CART_AGE_DAYS, STAGE_TWO_AFTER_HOURS } from "@/server/marketing";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("overview.title") };
}

const PERFORMANCE_DAYS = 90;

export default async function MarketingOverviewPage() {
  const { user, canWrite } = await pageMarketing("marketing.read");
  const [t, common, fmt, settings] = await Promise.all([getAdminTranslations("marketing"), getAdminTranslations("common"), marketingFormat(), getSettings()]);
  const now = new Date();
  const [feeds, consent, cartStats, performance] = await Promise.all([
    Promise.all(SUPPORTED_LOCALES.map((locale) => buildMerchantFeed(locale))),
    getConsentStats(now),
    getAbandonedCartStats(now),
    getMarketingPerformance({ from: new Date(now.getTime() - PERFORMANCE_DAYS * 24 * 60 * 60 * 1000), to: now }),
  ]);

  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader title={t("overview.title")} description={t("overview.description")} />
      <MarketingTabs active="overview" user={user} />

      <div className="flex flex-col gap-8">
        <Section
          id="merchant"
          title={t("merchant.title")}
          description={t("merchant.description")}
          actions={
            <Badge tone="neutral" dot>
              {common("status.notConnected")}
            </Badge>
          }
        >
          <Alert tone="info" title={t("merchant.notConnectedTitle")}>
            {t("merchant.notConnectedText")}
          </Alert>
          <Table label={t("merchant.feedsLabel")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("merchant.locale")}</TableHead>
                <TableHead>{t("merchant.url")}</TableHead>
                <TableHead className="text-right">{t("merchant.items")}</TableHead>
                <TableHead className="text-right">{t("merchant.skipped")}</TableHead>
                <TableHead>
                  <span className="sr-only">{common("actions.details")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {feeds.map((feed) => {
                const url = feedUrl(feed.locale);
                const skipped = feed.checks.filter((c) => !c.included).length;
                return (
                  <TableRow key={feed.locale}>
                    <TableCell className="font-medium">{t(`locales.${feed.locale}`)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={url} className="font-mono text-xs break-all underline underline-offset-4" target="_blank" rel="noopener noreferrer">
                          {url}
                        </a>
                        <CopyButton value={url} />
                      </div>
                      {feed.priceCountry === null ? <p className="mt-1 text-xs text-warning">{t("merchant.noTargetCountry")}</p> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmt.number(feed.itemCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt.number(skipped)}</TableCell>
                    <TableCell>
                      <Link href={`${MARKETING_ROUTES.feed}?locale=${feed.locale}`} className="text-sm font-medium underline underline-offset-4">
                        {t("merchant.check")}
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Section>

        <Section id="consent" title={t("consent.title")} description={t("consent.description")}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Stat label={t("consent.active")} value={fmt.number(consent.activeEmails)} hint={t("consent.activeHint")} icon={<MailCheck />} />
            <Stat label={t("consent.pending")} value={fmt.number(consent.pendingEmails)} hint={t("consent.pendingHint")} />
            <Stat label={t("consent.withdrawn")} value={fmt.number(consent.withdrawnLast30Days)} hint={t("consent.withdrawnHint")} />
          </div>
          {consent.bySource.length > 0 ? (
            <Table label={t("consent.bySource")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("consent.source")}</TableHead>
                  <TableHead className="text-right">{t("consent.emails")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {consent.bySource.map((row) => (
                  <TableRow key={row.source}>
                    <TableCell>{t.has(`sources.${row.source}`) ? t(`sources.${row.source}`) : row.source}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt.number(row.emails)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">{t("consent.empty")}</p>
          )}
          <p className="text-sm text-muted-foreground">
            {t("consent.signupPage")}{" "}
            <a href={`/${settings.shop.defaultLocale}/newsletter`} className="font-mono text-xs underline underline-offset-4" target="_blank" rel="noopener noreferrer">
              {`/${settings.shop.defaultLocale}/newsletter`}
            </a>
          </p>
        </Section>

        <Section id="cart" title={t("cart.title")} description={t("cart.description", { hours: STAGE_TWO_AFTER_HOURS, days: MAX_CART_AGE_DAYS })}>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <AbandonedCartForm enabled={settings.marketing.abandonedCartEnabled} delayMinutes={settings.marketing.abandonedCartDelayMinutes} canWrite={canWrite} />
            <div className="grid grid-cols-2 gap-4">
              <Stat label={t("cart.stage1")} value={fmt.number(cartStats.last30Days.stage1)} hint={t("cart.last30Days")} />
              <Stat label={t("cart.stage2")} value={fmt.number(cartStats.last30Days.stage2)} hint={t("cart.last30Days")} />
            </div>
          </div>
        </Section>

        <Section id="performance" title={t("performance.title", { days: PERFORMANCE_DAYS })} description={t("performance.description")}>
          {performance.byCode.length === 0 ? (
            <EmptyState icon={<BarChart3 />} title={t("performance.emptyTitle")} description={t("performance.emptyText")} />
          ) : (
            <>
              <Table label={t("performance.byCode")}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("performance.code")}</TableHead>
                    <TableHead>{t("performance.campaigns")}</TableHead>
                    <TableHead className="text-right">{t("performance.orders")}</TableHead>
                    <TableHead className="text-right">{t("performance.gross")}</TableHead>
                    <TableHead className="text-right">{t("performance.refunded")}</TableHead>
                    <TableHead className="text-right">{t("performance.net")}</TableHead>
                    <TableHead className="text-right">{t("performance.discount")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {performance.byCode.map((row) => (
                    <TableRow key={row.code}>
                      <TableCell className="font-mono text-xs">{row.code}</TableCell>
                      <TableCell>{row.campaignNames.length > 0 ? row.campaignNames.join(", ") : <span className="text-muted-foreground">{common("values.none")}</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt.number(row.orders)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt.money(row.grossCents)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt.money(row.refundedCents)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt.money(row.netRevenueCents)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt.money(row.discountCents)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ProductTable title={t("performance.topProducts")} rows={performance.topProducts} />
            </>
          )}
        </Section>
      </div>
    </AdminIntlProvider>
  );
}
