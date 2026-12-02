import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BadgePercent } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { listingHref, parsePage, parseSort } from "@/components/shop/catalog/listing";
import { ListingPagination, ListingToolbar } from "@/components/shop/catalog/listing-controls";
import { ProductGrid } from "@/components/shop/catalog/product-card";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { pageCountOf } from "@/lib/ui/pagination";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { listProducts } from "@/server/catalog";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "catalog" });
  const page = parsePage(query.page);
  return {
    title: t("offers.title"),
    description: t("offers.description"),
    alternates: localeAlternates(listingHref(SHOP_ROUTES.offers, { page }), locale),
    robots: parseSort(query.sort) !== "newest" ? { index: false, follow: true } : undefined,
  };
}

/**
 * Sonderangebote: nur Produkte mit belegter Ermaessigung nach Omnibus (Vorpreis = niedrigster Preis der letzten
 * 30 Tage laut price_history, src/server/catalog/omnibus.ts). Ohne volle 30 Tage Historie vor der Senkung liefert
 * listProducts({ onSale }) das Produkt nicht; ohne belegte Angebote zeigt die Seite den leeren Zustand.
 */
export default async function OffersPage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const page = parsePage(query.page);
  const sort = parseSort(query.sort);
  const [t, product, result] = await Promise.all([
    getTranslations({ locale, namespace: "catalog" }),
    getTranslations({ locale, namespace: "product" }),
    listProducts({ locale, onSale: true, sort, page }),
  ]);
  const pageCount = pageCountOf(result.total, result.pageSize);
  if (page > 1 && page > pageCount) notFound();

  return (
    <Container className="flex flex-col gap-8 py-8 sm:py-12">
      <SectionHeading as="h1" title={t("offers.title")} description={t("offers.description")} />
      {result.total === 0 ? (
        <EmptyState
          icon={<BadgePercent />}
          title={t("offers.empty.title")}
          description={t("offers.empty.text")}
          action={
            <Button asChild variant="outline">
              <Link href={SHOP_ROUTES.home}>{t("offers.empty.cta")}</Link>
            </Button>
          }
        />
      ) : (
        <section aria-label={product("listing.products")} className="flex flex-col gap-8">
          <ListingToolbar basePath={SHOP_ROUTES.offers} total={result.total} sort={sort} />
          <ProductGrid products={result.items} headingLevel="h2" priorityCount={4} />
          <ListingPagination basePath={SHOP_ROUTES.offers} page={page} pageCount={pageCount} sort={sort} className="mt-4" />
        </section>
      )}
    </Container>
  );
}
