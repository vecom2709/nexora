import type { ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/ui/cn";
import type { ListingFacets } from "@/server/catalog";
import {
  activeFilterCount,
  centsToEuroParam,
  listingHref,
  withoutFilter,
  type FilterRemoval,
  type ListingFilterState,
  type SortValue,
} from "./listing";

export type ListingFilterPanelProps = {
  /** Pfad der Liste ohne Sprache (z. B. /category/x oder /search). */
  basePath: string;
  facets: ListingFacets;
  filters: ListingFilterState;
  /** Auswahl der Gesamt-Lieferzeiten (leer = Lieferzeit unbekannt, kein Filter). */
  deliveryChoices: readonly number[];
  sort: SortValue;
  defaultSort: SortValue;
  query?: string;
  /** Kategorie-Auswahl (nur Suche): Links auf die Suche innerhalb einer Kategorie. */
  categoryLinks?: { slug: string; name: string; href: string; active: boolean }[];
  /** Weitere feste Parameter der Liste (bleiben beim Filtern erhalten). */
  extra?: Readonly<Record<string, string>>;
  /** Eindeutiges Praefix fuer Feld-IDs (Panel erscheint mobil und am Desktop). */
  idPrefix: string;
  className?: string;
};

const inputClasses =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-foreground tabular-nums transition-[border-color] duration-150 placeholder:text-subtle focus-visible:border-ring focus-visible:outline-offset-0";

/**
 * Filter als GET-Formular: funktioniert ohne JavaScript, alle Werte stehen in der URL (teilbar, Zurueck-Taste).
 * Zahlen zu den Werten stammen aus den echten Produkten des Umfangs.
 */
export function ListingFilterPanel({
  basePath,
  facets,
  filters,
  deliveryChoices,
  sort,
  defaultSort,
  query,
  categoryLinks,
  extra,
  idPrefix,
  className,
}: ListingFilterPanelProps) {
  const t = useTranslations("catalog");
  const locale = useLocale();
  const action = `/${locale}${basePath}`;
  const hasPriceRange = facets.priceMinCents !== null && facets.priceMaxCents !== null && facets.priceMaxCents > facets.priceMinCents;
  const resetHref = listingHref(basePath, { q: query, sort, defaultSort, extra });

  return (
    <form method="get" action={action} className={cn("flex flex-col gap-6", className)} aria-label={t("filters.title")}>
      {query ? <input type="hidden" name="q" value={query} /> : null}
      {sort !== defaultSort ? <input type="hidden" name="sort" value={sort} /> : null}
      {Object.entries(extra ?? {}).map(([key, value]) => (value ? <input key={key} type="hidden" name={key} value={value} /> : null))}

      {categoryLinks && categoryLinks.length > 0 ? (
        <nav aria-label={t("filters.category")} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-foreground">{t("filters.category")}</h3>
          <ul className="flex flex-col gap-1">
            {categoryLinks.map((entry) => (
              <li key={entry.slug}>
                <Link
                  href={entry.href}
                  aria-current={entry.active ? "true" : undefined}
                  className={cn(
                    "inline-flex min-h-9 items-center rounded-md px-2 text-sm transition-colors duration-150 hover:bg-muted",
                    entry.active ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                >
                  {entry.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {hasPriceRange ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold text-foreground">{t("filters.price")}</legend>
          <p id={`${idPrefix}-price-hint`} className="text-xs text-muted-foreground">
            {t("filters.priceRange", {
              min: formatMoney(facets.priceMinCents ?? 0, locale),
              max: formatMoney(facets.priceMaxCents ?? 0, locale),
            })}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${idPrefix}-min`} className="text-xs text-muted-foreground">
                {t("filters.priceMin")}
              </label>
              <input
                id={`${idPrefix}-min`}
                name="min"
                type="text"
                inputMode="decimal"
                pattern="\d{1,7}([.,]\d{1,2})?"
                autoComplete="off"
                defaultValue={filters.minCents !== null ? centsToEuroParam(filters.minCents) : ""}
                placeholder={centsToEuroParam(facets.priceMinCents ?? 0)}
                aria-describedby={`${idPrefix}-price-hint`}
                className={inputClasses}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${idPrefix}-max`} className="text-xs text-muted-foreground">
                {t("filters.priceMax")}
              </label>
              <input
                id={`${idPrefix}-max`}
                name="max"
                type="text"
                inputMode="decimal"
                pattern="\d{1,7}([.,]\d{1,2})?"
                autoComplete="off"
                defaultValue={filters.maxCents !== null ? centsToEuroParam(filters.maxCents) : ""}
                placeholder={centsToEuroParam(facets.priceMaxCents ?? 0)}
                aria-describedby={`${idPrefix}-price-hint`}
                className={inputClasses}
              />
            </div>
          </div>
        </fieldset>
      ) : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold text-foreground">{t("filters.availability")}</legend>
        <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-foreground">
          <input type="checkbox" name="stock" value="1" defaultChecked={filters.inStock} className="size-4 accent-accent" />
          <span>{t("filters.inStock")}</span>
          <span className="text-xs text-muted-foreground tabular-nums">({facets.inStockCount})</span>
        </label>
      </fieldset>

      {deliveryChoices.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-2 text-sm font-semibold text-foreground">{t("filters.delivery")}</legend>
          <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-foreground">
            <input type="radio" name="days" value="" defaultChecked={filters.maxDays === null} className="size-4 accent-accent" />
            <span>{t("filters.deliveryAny")}</span>
          </label>
          {deliveryChoices.map((days) => (
            <label key={days} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-foreground">
              <input
                type="radio"
                name="days"
                value={days}
                defaultChecked={filters.maxDays === days}
                className="size-4 accent-accent"
              />
              <span>{t("filters.deliveryUpTo", { days })}</span>
            </label>
          ))}
          <p className="mt-1 text-xs text-muted-foreground">{t("filters.deliveryNote")}</p>
        </fieldset>
      ) : null}

      {facets.options.map((option, index) => (
        <fieldset key={option.name} className="flex flex-col gap-1">
          <legend className="mb-2 text-sm font-semibold text-foreground">{option.name}</legend>
          <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto pr-1">
            {option.values.map((entry) => {
              const id = `${idPrefix}-o-${index}-${entry.value}`;
              return (
                <li key={entry.value}>
                  <label htmlFor={id} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-foreground">
                    <input
                      id={id}
                      type="checkbox"
                      name="o"
                      value={`${option.name}:${entry.value}`}
                      defaultChecked={(filters.options[option.name] ?? []).includes(entry.value)}
                      className="size-4 accent-accent"
                    />
                    <span>{entry.value}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">({entry.count})</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonVariants({ size: "md" })}>
          {t("filters.apply")}
        </button>
        {activeFilterCount(filters) > 0 ? (
          <Link href={resetHref} className="rounded-xs text-sm font-medium text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
            {t("filters.reset")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}

export type ActiveFilterChipsProps = {
  basePath: string;
  filters: ListingFilterState;
  sort: SortValue;
  defaultSort: SortValue;
  query?: string;
  extra?: Readonly<Record<string, string>>;
  className?: string;
};

/** Gesetzte Filter als Links zum Entfernen (ohne JavaScript bedienbar). */
export function ActiveFilterChips({ basePath, filters, sort, defaultSort, query, extra, className }: ActiveFilterChipsProps) {
  const t = useTranslations("catalog");
  const locale = useLocale();
  const chips: { key: string; label: string; remove: FilterRemoval }[] = [];
  if (filters.minCents !== null) chips.push({ key: "min", label: t("filters.chipMin", { price: formatMoney(filters.minCents, locale) }), remove: { kind: "min" } });
  if (filters.maxCents !== null) chips.push({ key: "max", label: t("filters.chipMax", { price: formatMoney(filters.maxCents, locale) }), remove: { kind: "max" } });
  if (filters.inStock) chips.push({ key: "stock", label: t("filters.inStock"), remove: { kind: "stock" } });
  if (filters.maxDays !== null) chips.push({ key: "days", label: t("filters.deliveryUpTo", { days: filters.maxDays }), remove: { kind: "days" } });
  for (const [name, values] of Object.entries(filters.options)) {
    for (const value of values) chips.push({ key: `o:${name}:${value}`, label: `${name}: ${value}`, remove: { kind: "option", name, value } });
  }
  if (chips.length === 0) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <span className="text-sm text-muted-foreground">{t("filters.active")}</span>
      <ul className="flex flex-wrap items-center gap-2">
        {chips.map((chip) => (
          <li key={chip.key}>
            <Link
              href={listingHref(basePath, { q: query, sort, defaultSort, extra, filters: withoutFilter(filters, chip.remove) })}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-sm text-foreground transition-colors duration-150 hover:bg-muted"
            >
              <span>{chip.label}</span>
              <X aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t("filters.remove")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Filter mobil als aufklappbarer Bereich, am Desktop als Seitenleiste (zwei Formulare mit eigenen Feld-IDs). */
export function ListingFiltersLayout(props: Omit<ListingFilterPanelProps, "idPrefix" | "className"> & { children: ReactNode }) {
  const t = useTranslations("catalog");
  const { children, ...panel } = props;
  const count = activeFilterCount(panel.filters);
  return (
    <div className="grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
      <aside className="hidden lg:block">
        <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-foreground">
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          {t("filters.title")}
        </h2>
        <ListingFilterPanel {...panel} idPrefix="filter-desktop" />
      </aside>
      <div className="flex min-w-0 flex-col gap-6">
        <details className="group rounded-lg border border-border bg-surface lg:hidden" open={count > 0 ? true : undefined}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-foreground">
            <SlidersHorizontal aria-hidden="true" className="size-4" />
            {count > 0 ? t("filters.titleCount", { count }) : t("filters.title")}
          </summary>
          <div className="border-t border-border p-4">
            <ListingFilterPanel {...panel} idPrefix="filter-mobile" />
          </div>
        </details>
        {children}
      </div>
    </div>
  );
}
