import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PackageOpen, SearchX } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { categoryTrail, decodeSlug, loadCategories, loadCategory, loadShippingWindow, siteOrigin } from "@/components/shop/catalog/data";
import { JsonLd } from "@/components/shop/catalog/json-ld";
import {
  activeFilterCount,
  breadcrumbJsonLd,
  DEFAULT_SORT,
  deliveryChoices,
  excerpt,
  listingHref,
  maxLeadTimeFor,
  parseFilters,
  parsePage,
  parseSort,
} from "@/components/shop/catalog/listing";
import { ListingPagination, ListingToolbar } from "@/components/shop/catalog/listing-controls";
import { ActiveFilterChips, ListingFiltersLayout } from "@/components/shop/catalog/listing-filters";
import { ProductGrid } from "@/components/shop/catalog/product-card";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { Breadcrumbs, type BreadcrumbItem } from "@/components/ui/navigation";
import { localeAlternates, localizedPath } from "@/i18n/alternates";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { pageCountOf } from "@/lib/ui/pagination";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getListingFacets, listProducts } from "@/server/catalog";

type PageProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ locale, slug: rawSlug }, query] = await Promise.all([params, searchParams]);
  const slug = decodeSlug(rawSlug);
  if (!hasLocale(routing.locales, locale) || !slug) return {};
  const category = await loadCategory(slug, locale);
  if (!category) return {};

  const t = await getTranslations({ locale, namespace: "product" });
  const page = parsePage(query.page);
  const sort = parseSort(query.sort);
  const filtered = activeFilterCount(parseFilters(query)) > 0;
  const title = page > 1 ? t("category.metaTitlePage", { name: category.name, page }) : category.name;
  const description = category.description ? excerpt(category.description) : t("category.metaDescription", { name: category.name });
  // Kanonisch ist die Seite ohne Sortierung und Filter; Folgeseiten behalten ihre Seitenzahl.
  const canonicalPath = listingHref(SHOP_ROUTES.category(category.slug), { page });

  return {
    title,
    description,
    alternates: localeAlternates(canonicalPath, locale),
    // Umsortierte oder gefilterte Ansichten zeigen Teilmengen derselben Produkte: nicht eigens indexieren.
    robots: sort !== DEFAULT_SORT || filtered ? { index: false, follow: true } : undefined,
    openGraph: {
      type: "website",
      title,
      description,
      url: localizedPath(canonicalPath, locale),
      locale,
      images: category.imageUrl ? [{ url: category.imageUrl, alt: category.name }] : undefined,
    },
  };
}

export default async function CategoryPage({ params, searchParams }: PageProps) {
  const [{ locale, slug: rawSlug }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const slug = decodeSlug(rawSlug);
  if (!slug) notFound();
  const category = await loadCategory(slug, locale);
  if (!category) notFound();

  const page = parsePage(query.page);
  const sort = parseSort(query.sort);
  const filters = parseFilters(query);
  const basePath = SHOP_ROUTES.category(category.slug);
  const shipping = await loadShippingWindow();
  const shippingMax = shipping?.max ?? null;

  const [t, catalog, nav, common, categories, facets, result] = await Promise.all([
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "catalog" }),
    getTranslations({ locale, namespace: "nav" }),
    getTranslations({ locale, namespace: "common" }),
    loadCategories(locale),
    getListingFacets({ locale, categorySlug: category.slug }),
    listProducts({
      locale,
      categorySlug: category.slug,
      sort,
      page,
      minPriceCents: filters.minCents,
      maxPriceCents: filters.maxCents,
      inStockOnly: filters.inStock,
      maxLeadTimeDays: maxLeadTimeFor(filters.maxDays, shippingMax),
      options: Object.keys(filters.options).length > 0 ? filters.options : undefined,
    }),
  ]);

  const pageCount = pageCountOf(result.total, result.pageSize);
  // Seitenzahl jenseits des Endes (veralteter Link): 404 statt einer leeren Liste.
  if (page > 1 && page > pageCount) notFound();

  const trail = categoryTrail(categories, category.slug);
  const children = categories.filter((entry) => entry.parentId === category.id);
  const breadcrumbs: BreadcrumbItem[] = [
    { label: nav("home"), href: SHOP_ROUTES.home },
    ...trail.map((entry) => ({ label: entry.name, href: SHOP_ROUTES.category(entry.slug) })),
  ];
  const origin = siteOrigin();
  const filtered = activeFilterCount(filters) > 0;

  return (
    <Container className="flex flex-col gap-10 py-8 sm:py-12">
      <JsonLd
        data={breadcrumbJsonLd([
          { name: nav("home"), url: `${origin}${localizedPath(SHOP_ROUTES.home, locale)}` },
          ...trail.map((entry) => ({ name: entry.name, url: `${origin}${localizedPath(SHOP_ROUTES.category(entry.slug), locale)}` })),
        ])}
      />
      <div className="flex flex-col gap-6">
        <Breadcrumbs items={breadcrumbs} label={common("a11y.breadcrumb")} linkComponent={Link} />
        <SectionHeading as="h1" title={category.name} description={category.description ?? undefined} />
      </div>

      {children.length > 0 ? (
        <nav aria-label={t("category.subcategories")}>
          <ul className="flex flex-wrap gap-2">
            {children.map((child) => (
              <li key={child.id}>
                <Link
                  href={SHOP_ROUTES.category(child.slug)}
                  className="inline-flex h-10 items-center rounded-full border border-border-strong bg-surface px-4 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-muted"
                >
                  {child.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {facets.total === 0 ? (
        <EmptyState
          icon={<PackageOpen />}
          title={t("category.empty.title")}
          description={t("category.empty.text")}
          action={
            <Button asChild variant="outline">
              <Link href={SHOP_ROUTES.home}>{t("category.empty.home")}</Link>
            </Button>
          }
        />
      ) : (
        <ListingFiltersLayout
          basePath={basePath}
          facets={facets}
          filters={filters}
          deliveryChoices={deliveryChoices(facets.leadTimes, shippingMax)}
          sort={sort}
          defaultSort={DEFAULT_SORT}
        >
          <section aria-label={t("listing.products")} className="flex flex-col gap-6">
            <ListingToolbar basePath={basePath} total={result.total} sort={sort} filters={filters} />
            <ActiveFilterChips basePath={basePath} filters={filters} sort={sort} defaultSort={DEFAULT_SORT} />
            {result.total === 0 ? (
              <EmptyState
                icon={<SearchX />}
                title={catalog("filters.empty.title")}
                description={catalog("filters.empty.text")}
                action={
                  filtered ? (
                    <Button asChild variant="outline">
                      <Link href={listingHref(basePath, { sort })}>{catalog("filters.reset")}</Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <ProductGrid products={result.items} headingLevel="h2" priorityCount={3} className="lg:grid-cols-3" />
                <ListingPagination basePath={basePath} page={page} pageCount={pageCount} sort={sort} filters={filters} className="mt-4" />
              </>
            )}
          </section>
        </ListingFiltersLayout>
      )}
    </Container>
  );
}
