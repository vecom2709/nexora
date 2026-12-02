import { useTranslations } from "next-intl";
import { Pagination } from "@/components/ui/navigation";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/ui/cn";
import { DEFAULT_SORT, SORT_VALUES, listingHref, type ListingFilterState, type SortValue } from "./listing";

export type ListingToolbarProps = {
  /** Pfad der Liste ohne Sprache (z. B. /category/x oder /search). */
  basePath: string;
  total: number;
  sort: SortValue;
  query?: string;
  /** Angebotene Sortierungen (Suche zusaetzlich "relevance"). */
  sorts?: readonly SortValue[];
  /** Sortierung ohne URL-Parameter. */
  defaultSort?: SortValue;
  /** Aktive Filter bleiben beim Umsortieren erhalten. */
  filters?: ListingFilterState;
  extra?: Readonly<Record<string, string>>;
  className?: string;
};

/**
 * Trefferzahl und Sortierung. Die Sortierung besteht aus echten Links - sie funktioniert ohne JavaScript
 * und ist mit Tab/Enter bedienbar; die aktive Sortierung traegt aria-current.
 */
export function ListingToolbar({ basePath, total, sort, query, sorts = SORT_VALUES, defaultSort = DEFAULT_SORT, filters, extra, className }: ListingToolbarProps) {
  const t = useTranslations("product");
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border pb-4", className)}>
      <p className="text-sm text-muted-foreground tabular-nums">{t("listing.count", { count: total })}</p>
      <nav aria-label={t("listing.sort.label")} className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span aria-hidden="true" className="text-sm text-muted-foreground">
          {t("listing.sort.label")}
        </span>
        <ul className="flex flex-wrap items-center gap-1.5">
          {sorts.map((value) => {
            const active = value === sort;
            return (
              <li key={value}>
                <Link
                  href={listingHref(basePath, { q: query, sort: value, filters, defaultSort, extra })}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "inline-flex h-10 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-150",
                    active ? "border-foreground bg-foreground text-background" : "border-border-strong text-foreground hover:bg-muted",
                  )}
                >
                  {t(`listing.sort.${value}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

export type ListingPaginationProps = {
  basePath: string;
  page: number;
  pageCount: number;
  sort: SortValue;
  query?: string;
  defaultSort?: SortValue;
  filters?: ListingFilterState;
  extra?: Readonly<Record<string, string>>;
  className?: string;
};

/** Blaetterleiste mit uebersetzten Beschriftungen und sprachbewussten Links. */
export function ListingPagination({ basePath, page, pageCount, sort, query, defaultSort, filters, extra, className }: ListingPaginationProps) {
  const common = useTranslations("common");
  if (pageCount <= 1) return null;
  return (
    <div className={cn("flex flex-col items-center gap-3", className)}>
      <Pagination
        page={page}
        pageCount={pageCount}
        hrefFor={(target) => listingHref(basePath, { q: query, sort, page: target, filters, defaultSort, extra })}
        linkComponent={Link}
        labels={{
          label: common("pagination.label"),
          previous: common("pagination.previous"),
          next: common("pagination.next"),
          page: (target) => common("pagination.page", { page: target }),
          current: (target) => common("pagination.current", { page: target }),
        }}
      />
      <p className="text-sm text-muted-foreground tabular-nums">{common("pagination.summary", { page, total: pageCount })}</p>
    </div>
  );
}
