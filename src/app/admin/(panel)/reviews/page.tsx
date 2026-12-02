import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/shell/page-header";
import { RatingStars } from "@/components/shop/product/rating-stars";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/layout";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { AdminIntlProvider } from "@/i18n/admin-provider";
import { localizedPath } from "@/i18n/alternates";
import { DEFAULT_LOCALE } from "@/lib/countries";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/ui/cn";
import { ADMIN_ROUTES, SHOP_ROUTES } from "@/lib/ui/routes";
import type { Tone } from "@/lib/ui/status";
import { requirePermissionOrRedirect } from "@/server/auth";
import { adminListReviews, REVIEW_NOTE_MAX, REVIEW_STATUSES, type ReviewStatus } from "@/server/reviews";
import { ModerationForm } from "./moderation-form";

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;
const STATUS_TONE: Record<ReviewStatus, Tone> = { pending: "warning", published: "success", rejected: "neutral" };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Moderation der Bewertungen aus verifizierten Bestellungen (Standardansicht: ausstehend). */
export default async function AdminReviewsPage({ searchParams }: PageProps) {
  const user = await requirePermissionOrRedirect("service.read", { loginPath: ADMIN_ROUTES.login });
  const query = await searchParams;
  const rawStatus = first(query.status);
  const status: ReviewStatus | null =
    rawStatus === "all" ? null : (REVIEW_STATUSES as readonly string[]).includes(rawStatus ?? "") ? (rawStatus as ReviewStatus) : "pending";
  const pageRaw = Number(first(query.page) ?? "1");
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? Math.min(pageRaw, 10_000) : 1;

  const [t, common, locale, result] = await Promise.all([
    getAdminTranslations("reviews"),
    getAdminTranslations("common"),
    getAdminLocale(),
    adminListReviews({ status: status ?? undefined, page, pageSize: PAGE_SIZE }),
  ]);
  const canModerate = can(user.role, "service.write");
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Rome" });
  const tabs: { key: ReviewStatus | "all"; label: string }[] = [
    { key: "pending", label: t("status.pending") },
    { key: "published", label: t("status.published") },
    { key: "rejected", label: t("status.rejected") },
    { key: "all", label: t("status.all") },
  ];
  const activeTab = status ?? "all";
  const hrefFor = (next: { status?: ReviewStatus | "all"; page?: number }) => {
    const params = new URLSearchParams();
    const s = next.status ?? activeTab;
    if (s !== "pending") params.set("status", s);
    if (next.page && next.page > 1) params.set("page", String(next.page));
    const qs = params.toString();
    return qs ? `${ADMIN_ROUTES.reviews}?${qs}` : ADMIN_ROUTES.reviews;
  };

  return (
    <AdminIntlProvider namespaces={["reviews"]}>
      <AdminPageHeader title={t("title")} description={t("description")} />

      <nav aria-label={t("filterLabel")} className="mb-6">
        <ul className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <li key={tab.key}>
              <Link
                href={hrefFor({ status: tab.key, page: 1 })}
                aria-current={tab.key === activeTab ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 items-center rounded-full border px-3.5 text-sm font-medium transition-colors duration-150",
                  tab.key === activeTab ? "border-foreground bg-foreground text-background" : "border-border-strong text-foreground hover:bg-muted",
                )}
              >
                {tab.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <p className="mb-4 text-sm text-muted-foreground">{common("pagination.results", { count: result.total })}</p>

      {result.items.length === 0 ? (
        <EmptyState icon={<MessageSquare />} title={status === "pending" ? t("empty.pending") : common("empty.filtered")} description={t("empty.text")} />
      ) : (
        <ul className="flex flex-col gap-4">
          {result.items.map((review) => (
            <li key={review.id} className="rounded-xl border border-border bg-surface p-5">
              <article aria-labelledby={`review-${review.id}`} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <RatingStars value={review.rating} label={t("rating", { rating: review.rating })} />
                    <Badge tone={STATUS_TONE[review.status]} dot>
                      {t(`status.${review.status}`)}
                    </Badge>
                    <span className="text-xs text-muted-foreground uppercase">{review.locale}</span>
                  </div>
                  <h2 id={`review-${review.id}`} className="text-base font-semibold text-foreground">
                    {review.title ?? <span className="font-normal text-muted-foreground">{t("noTitle")}</span>}
                  </h2>
                  {review.body ? <p className="text-sm whitespace-pre-line text-foreground">{review.body}</p> : <p className="text-sm text-muted-foreground">{t("noBody")}</p>}
                  <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
                    <div>
                      <dt className="inline">{t("fields.product")}: </dt>
                      <dd className="inline">
                        <a
                          href={localizedPath(SHOP_ROUTES.product(review.productSlug), DEFAULT_LOCALE)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
                        >
                          {review.productName}
                        </a>
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">{t("fields.order")}: </dt>
                      <dd className="inline font-mono">{review.orderNumber}</dd>
                    </div>
                    <div>
                      <dt className="inline">{t("fields.author")}: </dt>
                      <dd className="inline">{review.authorName ?? t("anonymous")}</dd>
                    </div>
                    <div>
                      <dt className="inline">{t("fields.customer")}: </dt>
                      <dd className="inline">{review.customerEmail ?? common("status.unknown")}</dd>
                    </div>
                    <div>
                      <dt className="inline">{t("fields.created")}: </dt>
                      <dd className="inline">
                        <time dateTime={review.createdAt.toISOString()}>{dateFormat.format(review.createdAt)}</time>
                      </dd>
                    </div>
                    {review.moderatedAt ? (
                      <div>
                        <dt className="inline">{t("fields.moderated")}: </dt>
                        <dd className="inline">
                          <time dateTime={review.moderatedAt.toISOString()}>{dateFormat.format(review.moderatedAt)}</time>
                        </dd>
                      </div>
                    ) : null}
                    {review.moderationNote ? (
                      <div className="sm:col-span-2">
                        <dt className="inline">{t("fields.note")}: </dt>
                        <dd className="inline">{review.moderationNote}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
                {canModerate ? (
                  <ModerationForm reviewId={review.id} status={review.status} noteMax={REVIEW_NOTE_MAX} />
                ) : (
                  <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 ? (
        <nav aria-label={common("pagination.label")} className="mt-6 flex flex-wrap items-center gap-3 text-sm">
          {page > 1 ? (
            <Link href={hrefFor({ page: page - 1 })} className="rounded-md border border-border-strong px-3 py-1.5 hover:bg-muted">
              {common("pagination.previous")}
            </Link>
          ) : null}
          <span className="text-muted-foreground">{common("pagination.pageOf", { page, pages })}</span>
          {page < pages ? (
            <Link href={hrefFor({ page: page + 1 })} className="rounded-md border border-border-strong px-3 py-1.5 hover:bg-muted">
              {common("pagination.next")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </AdminIntlProvider>
  );
}
