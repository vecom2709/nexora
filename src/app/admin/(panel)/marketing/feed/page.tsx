import type { Metadata } from "next";
import Link from "next/link";
import { PackageSearch } from "lucide-react";
import { CopyButton } from "@/components/admin/marketing/forms";
import { MarketingTabs, Section, marketingFormat, pageMarketing } from "@/components/admin/marketing/page-parts";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Badge, EmptyState, Stat, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { buildMerchantFeed, feedUrl } from "@/server/marketing";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("feed.title") };
}

const FILTERS = ["excluded", "included", "all"] as const;
type Filter = (typeof FILTERS)[number];

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function FeedCheckPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await pageMarketing("marketing.read");
  const params = await searchParams;
  const rawLocale = first(params.locale);
  const locale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(rawLocale ?? "") ? (rawLocale as Locale) : DEFAULT_LOCALE;
  const rawFilter = first(params.filter);
  const filter: Filter = (FILTERS as readonly string[]).includes(rawFilter ?? "") ? (rawFilter as Filter) : "excluded";
  const [t, fmt, feed] = await Promise.all([getAdminTranslations("marketing"), marketingFormat(), buildMerchantFeed(locale)]);
  const excluded = feed.checks.filter((c) => !c.included);
  const rows = filter === "all" ? feed.checks : filter === "included" ? feed.checks.filter((c) => c.included) : excluded;
  const href = (next: { locale?: Locale; filter?: Filter }) => `${MARKETING_ROUTES.feed}?locale=${next.locale ?? locale}&filter=${next.filter ?? filter}`;
  const url = feedUrl(locale);

  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader
        title={t("feed.title")}
        description={t("feed.description")}
        breadcrumbs={[{ label: t("overview.title"), href: MARKETING_ROUTES.overview }, { label: t("feed.title") }]}
      />
      <MarketingTabs active="feed" user={user} />

      <div className="flex flex-col gap-6">
        <nav aria-label={t("feed.localeNav")} className="flex flex-wrap gap-2">
          {SUPPORTED_LOCALES.map((l) => (
            <Link
              key={l}
              href={href({ locale: l })}
              aria-current={l === locale ? "page" : undefined}
              className={l === locale ? "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground" : "rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted"}
            >
              {t(`locales.${l}`)}
            </Link>
          ))}
        </nav>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Stat label={t("feed.items")} value={fmt.number(feed.itemCount)} hint={t("feed.itemsHint")} />
          <Stat label={t("feed.productsIncluded")} value={fmt.number(feed.checks.length - excluded.length)} />
          <Stat label={t("feed.productsExcluded")} value={fmt.number(excluded.length)} />
        </div>

        <Section
          id="feed-url"
          title={t("feed.urlTitle")}
          description={
            feed.priceCountry
              ? t("feed.urlDescription", { country: feed.priceCountry, shipping: feed.shippingCountries.join(", ") })
              : t("merchant.noTargetCountry")
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <a href={url} target="_blank" rel="noopener noreferrer" className="font-mono text-sm break-all underline underline-offset-4">
              {url}
            </a>
            <CopyButton value={url} />
          </div>
        </Section>

        <nav aria-label={t("feed.filterNav")} className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Link
              key={f}
              href={href({ filter: f })}
              aria-current={f === filter ? "page" : undefined}
              className={f === filter ? "rounded-md bg-muted px-3 py-1.5 text-sm font-semibold text-foreground" : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"}
            >
              {t(`feed.filters.${f}`)}
            </Link>
          ))}
        </nav>

        {rows.length === 0 ? (
          <EmptyState icon={<PackageSearch />} title={feed.checks.length === 0 ? t("feed.noProducts") : t("feed.emptyFilter")} />
        ) : (
          <Table label={t("feed.tableLabel")}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("feed.product")}</TableHead>
                <TableHead>{t("feed.status")}</TableHead>
                <TableHead>{t("feed.reasons")}</TableHead>
                <TableHead>{t("feed.warnings")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((check) => (
                <TableRow key={check.productId}>
                  <TableCell>
                    <Link href={`${ADMIN_ROUTES.products}/${check.productId}`} className="font-medium underline underline-offset-4">
                      {check.name ?? check.slug}
                    </Link>
                    {check.name === null ? <span className="ml-2 text-xs text-muted-foreground">({t("feed.noName")})</span> : null}
                  </TableCell>
                  <TableCell>
                    {check.included ? (
                      <Badge tone="success" dot>
                        {t("feed.included", { count: check.itemCount })}
                      </Badge>
                    ) : (
                      <Badge tone="warning" dot>
                        {t("feed.excluded")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {check.reasons.length > 0 ? (
                      <ul className="flex list-disc flex-col gap-0.5 pl-4 text-sm">
                        {check.reasons.map((r) => (
                          <li key={r}>{t(`reasons.${r}`)}</li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-sm text-muted-foreground">–</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {check.warnings.length > 0 ? (
                      <ul className="flex list-disc flex-col gap-0.5 pl-4 text-sm text-muted-foreground">
                        {check.warnings.map((w) => (
                          <li key={w}>{t(`warnings.${w}`)}</li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-sm text-muted-foreground">–</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </AdminIntlProvider>
  );
}
