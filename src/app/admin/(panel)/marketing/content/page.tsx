import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { DraftCard, GenerateDraftsForm } from "@/components/admin/marketing/forms";
import { MarketingTabs, Section, marketingFormat, pageMarketing } from "@/components/admin/marketing/page-parts";
import { MARKETING_ROUTES } from "@/components/admin/marketing/routes";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { Alert, Badge, EmptyState, Pagination } from "@/components/ui";
import { getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { CONTENT_STATUSES, listCampaigns, listContentDrafts, listProductOptions, type ContentStatus } from "@/server/marketing";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getAdminTranslations("marketing");
  return { title: t("content.title") };
}

const PAGE_SIZE = 10;
const STATUS_TONE = { draft: "neutral", approved: "info", published_manually: "success" } as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ContentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, canWrite } = await pageMarketing("marketing.read");
  const params = await searchParams;
  const rawLocale = first(params.locale);
  const locale: Locale = (SUPPORTED_LOCALES as readonly string[]).includes(rawLocale ?? "") ? (rawLocale as Locale) : DEFAULT_LOCALE;
  const rawStatus = first(params.status);
  const status = (CONTENT_STATUSES as readonly string[]).includes(rawStatus ?? "") ? (rawStatus as ContentStatus) : undefined;
  const page = Math.max(1, Number.parseInt(first(params.page) ?? "1", 10) || 1);

  const [t, common, fmt, drafts, products, campaigns] = await Promise.all([
    getAdminTranslations("marketing"),
    getAdminTranslations("common"),
    marketingFormat(),
    listContentDrafts({ status, page, pageSize: PAGE_SIZE }),
    canWrite ? listProductOptions(locale) : Promise.resolve([]),
    canWrite ? listCampaigns() : Promise.resolve([]),
  ]);
  const pages = Math.max(1, Math.ceil(drafts.total / PAGE_SIZE));
  const statusHref = (s: ContentStatus | undefined) => `${MARKETING_ROUTES.content}?locale=${locale}${s ? `&status=${s}` : ""}`;

  return (
    <AdminIntlProvider namespaces={["marketing"]}>
      <AdminPageHeader title={t("content.title")} description={t("content.description")} />
      <MarketingTabs active="content" user={user} />

      <Alert tone="warning" className="mb-6" title={t("content.manualTitle")}>
        {t("content.manualText")}
      </Alert>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[22rem_1fr]">
        {canWrite ? (
          <Section id="generate" title={t("content.generateTitle")} description={t("content.generateDescription")}>
            <GenerateDraftsForm
              locale={locale}
              locales={SUPPORTED_LOCALES.map((l) => ({ value: l, label: t(`locales.${l}`) }))}
              products={products}
              campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))}
            />
          </Section>
        ) : null}

        <div className="flex min-w-0 flex-col gap-4">
          <nav aria-label={t("content.statusNav")} className="flex flex-wrap gap-2">
            {[undefined, ...CONTENT_STATUSES].map((s) => (
              <Link
                key={s ?? "all"}
                href={statusHref(s)}
                aria-current={s === status ? "page" : undefined}
                className={s === status ? "rounded-md bg-muted px-3 py-1.5 text-sm font-semibold text-foreground" : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"}
              >
                {s ? t(`contentStatus.${s}`) : common("values.all")}
              </Link>
            ))}
          </nav>

          {drafts.items.length === 0 ? (
            <EmptyState icon={<FileText />} title={status ? common("empty.filtered") : t("content.emptyTitle")} description={status ? undefined : t("content.emptyText")} />
          ) : (
            <ul className="flex flex-col gap-4">
              {drafts.items.map((draft) => (
                <li key={draft.id}>
                  <article aria-labelledby={`draft-${draft.id}`} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 shadow-xs">
                    <header className="flex flex-wrap items-center justify-between gap-2">
                      <h2 id={`draft-${draft.id}`} className="text-base font-semibold text-foreground">
                        {draft.title ?? draft.productName ?? t("content.untitled")}
                      </h2>
                      <div className="flex flex-wrap items-center gap-2">
                        {draft.platform ? <Badge tone="accent">{t.has(`platforms.${draft.platform}`) ? t(`platforms.${draft.platform}`) : draft.platform}</Badge> : null}
                        <Badge tone="neutral">{t(`locales.${draft.locale}`)}</Badge>
                        <Badge tone={STATUS_TONE[draft.status]} dot>
                          {t(`contentStatus.${draft.status}`)}
                        </Badge>
                      </div>
                    </header>
                    <p className="text-xs text-muted-foreground">
                      {t("content.createdAt", { date: fmt.dateTime(draft.createdAt) })}
                      {draft.publishedAt ? ` · ${t("content.publishedAt", { date: fmt.dateTime(draft.publishedAt) })}` : ""}
                    </p>
                    <DraftCard draft={{ id: draft.id, title: draft.title, body: draft.body, status: draft.status, platform: draft.platform }} canWrite={canWrite} />
                  </article>
                </li>
              ))}
            </ul>
          )}

          {pages > 1 ? (
            <Pagination
              page={page}
              pageCount={pages}
              hrefFor={(p: number) => `${statusHref(status)}&page=${p}`}
              labels={{
                label: common("pagination.label"),
                previous: common("pagination.previous"),
                next: common("pagination.next"),
                page: (p: number) => common("pagination.pageOf", { page: p, pages }),
                current: (p: number) => common("pagination.pageOf", { page: p, pages }),
              }}
            />
          ) : null}
        </div>
      </div>
    </AdminIntlProvider>
  );
}
