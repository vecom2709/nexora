import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Search, SearchX } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { loadCategories, loadShippingWindow } from "@/components/shop/catalog/data";
import {
  activeFilterCount,
  DEFAULT_SEARCH_SORT,
  deliveryChoices,
  listingHref,
  maxLeadTimeFor,
  parseFilters,
  parsePage,
  parseQuery,
  parseSearchSort,
  SEARCH_SORT_VALUES,
} from "@/components/shop/catalog/listing";
import { ListingPagination, ListingToolbar } from "@/components/shop/catalog/listing-controls";
import { ActiveFilterChips, ListingFiltersLayout } from "@/components/shop/catalog/listing-filters";
import { ProductGrid } from "@/components/shop/catalog/product-card";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { pageCountOf } from "@/lib/ui/pagination";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getListingFacets, searchProducts } from "@/server/catalog";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "product" });
  const q = parseQuery(query.q);
  return {
    title: q ? t("search.metaTitle", { query: q }) : t("search.title"),
    alternates: localeAlternates(SHOP_ROUTES.search, locale),
    // Suchergebnisse sind beliebig viele Varianten derselben Inhalte: nicht indexieren.
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const q = parseQuery(query.q);
  const page = parsePage(query.page);
  const sort = parseSearchSort(query.sort);
  const filters = parseFilters(query);
  const categoryParam = (firstValue(query.cat) ?? "").trim().slice(0, 200);
  const formAction = `/${locale}${SHOP_ROUTES.search}`;
  const shipping = await loadShippingWindow();
  const shippingMax = shipping?.max ?? null;

  const [t, catalog, nav, categories] = await Promise.all([
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "catalog" }),
    getTranslations({ locale, namespace: "nav" }),
    loadCategories(locale),
  ]);
  const category = categoryParam ? (categories.find((entry) => entry.slug === categoryParam) ?? null) : null;

  const [result, facets] = q
    ? await Promise.all([
        searchProducts({
          locale,
          search: q,
          categorySlug: category?.slug,
          sort,
          page,
          minPriceCents: filters.minCents,
          maxPriceCents: filters.maxCents,
          inStockOnly: filters.inStock,
          maxLeadTimeDays: maxLeadTimeFor(filters.maxDays, shippingMax),
          options: Object.keys(filters.options).length > 0 ? filters.options : undefined,
        }),
        getListingFacets({ locale, search: q, categorySlug: category?.slug }),
      ])
    : [null, null];

  // Bei korrigierter Schreibweise beziehen sich Facetten und Links auf den korrigierten Begriff.
  const effectiveQuery = result?.correctedFrom ? result.query : q;
  const effectiveFacets = result?.correctedFrom ? await getListingFacets({ locale, search: effectiveQuery, categorySlug: category?.slug }) : facets;
  const pageCount = result ? pageCountOf(result.total, result.pageSize) : 1;
  // Seitenzahl jenseits des Endes: auf die erste Seite der Treffer verweisen statt eine leere Liste zu zeigen.
  const beyondEnd = result !== null && result.total > 0 && result.items.length === 0;
  const filtered = activeFilterCount(filters) > 0;
  const basePath = SHOP_ROUTES.search;
  const extra = category ? { cat: category.slug } : undefined;
  const hrefBase = (opts: { filters?: typeof filters } = {}) =>
    listingHref(basePath, { q: effectiveQuery, sort, defaultSort: DEFAULT_SEARCH_SORT, filters: opts.filters, extra });
  const categoryLinks = effectiveFacets && effectiveFacets.total > 0
    ? [
        {
          slug: "",
          name: catalog("filters.allCategories"),
          href: listingHref(SHOP_ROUTES.search, { q: effectiveQuery, sort, defaultSort: DEFAULT_SEARCH_SORT }),
          active: category === null,
        },
        ...categories
          .filter((entry) => entry.parentId === null)
          .map((entry) => ({
            slug: entry.slug,
            name: entry.name,
            href: listingHref(SHOP_ROUTES.search, { q: effectiveQuery, sort, defaultSort: DEFAULT_SEARCH_SORT, extra: { cat: entry.slug } }),
            active: category?.id === entry.id,
          })),
      ]
    : [];

  return (
    <Container className="flex flex-col gap-8 py-8 sm:py-12">
      <SectionHeading
        as="h1"
        eyebrow={q ? t("search.title") : undefined}
        title={effectiveQuery ? t("search.heading", { query: effectiveQuery }) : t("search.title")}
      />

      <form role="search" method="get" action={formAction} className="flex w-full max-w-xl items-stretch gap-2">
        <label htmlFor="search-page-input" className="sr-only">
          {nav("search.label")}
        </label>
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            id="search-page-input"
            type="search"
            name="q"
            defaultValue={q}
            required
            maxLength={120}
            autoComplete="off"
            enterKeyHint="search"
            placeholder={nav("search.placeholder")}
            className="h-11 w-full rounded-md border border-border-strong bg-surface pr-4 pl-10 text-base text-foreground transition-[border-color] duration-150 placeholder:text-subtle focus-visible:border-ring focus-visible:outline-offset-0"
          />
        </div>
        <Button type="submit">{nav("search.submit")}</Button>
      </form>

      {result?.correctedFrom ? (
        <p role="status" className="text-sm text-muted-foreground">
          {catalog("search.corrected", { original: result.correctedFrom, corrected: result.query })}
        </p>
      ) : null}

      {result === null || effectiveFacets === null ? (
        <EmptyState icon={<Search />} title={t("search.prompt.title")} description={t("search.prompt.text")} />
      ) : effectiveFacets.total === 0 && result.total === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title={t("search.empty.title", { query: q })}
          description={t("search.empty.text")}
          action={
            <Button asChild variant="outline">
              <Link href={SHOP_ROUTES.home}>{t("search.empty.home")}</Link>
            </Button>
          }
        />
      ) : (
        <ListingFiltersLayout
          basePath={SHOP_ROUTES.search}
          facets={effectiveFacets}
          filters={filters}
          deliveryChoices={deliveryChoices(effectiveFacets.leadTimes, shippingMax)}
          sort={sort}
          defaultSort={DEFAULT_SEARCH_SORT}
          query={effectiveQuery}
          categoryLinks={categoryLinks}
          extra={extra}
        >
          <section aria-label={t("listing.products")} className="flex flex-col gap-6">
            <ListingToolbar
              basePath={basePath}
              total={result.total}
              sort={sort}
              query={effectiveQuery}
              sorts={SEARCH_SORT_VALUES}
              defaultSort={DEFAULT_SEARCH_SORT}
              filters={filters}
              extra={extra}
            />
            <ActiveFilterChips basePath={basePath} filters={filters} sort={sort} defaultSort={DEFAULT_SEARCH_SORT} query={effectiveQuery} extra={extra} />
            {beyondEnd ? (
              <EmptyState
                icon={<SearchX />}
                title={t("search.beyond.title")}
                action={
                  <Button asChild variant="outline">
                    <Link href={hrefBase({ filters })}>{t("search.beyond.first")}</Link>
                  </Button>
                }
              />
            ) : result.total === 0 ? (
              <EmptyState
                icon={<SearchX />}
                title={catalog("filters.empty.title")}
                description={catalog("filters.empty.text")}
                action={
                  filtered ? (
                    <Button asChild variant="outline">
                      <Link href={hrefBase()}>{catalog("filters.reset")}</Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <ProductGrid products={result.items} headingLevel="h2" priorityCount={3} className="lg:grid-cols-3" />
                <ListingPagination
                  basePath={basePath}
                  page={page}
                  pageCount={pageCount}
                  sort={sort}
                  query={effectiveQuery}
                  defaultSort={DEFAULT_SEARCH_SORT}
                  filters={filters}
                  extra={extra}
                  className="mt-4"
                />
              </>
            )}
          </section>
        </ListingFiltersLayout>
      )}
    </Container>
  );
}
