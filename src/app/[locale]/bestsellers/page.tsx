import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProductGrid } from "@/components/shop/catalog/product-card";
import { Container, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { BESTSELLER_WINDOW_DAYS, listBestsellers } from "@/server/catalog";

type PageProps = { params: Promise<{ locale: string }> };

/** Aus aktuellen Verkaufsdaten: nie statisch zwischenspeichern. */
export const dynamic = "force-dynamic";

const BESTSELLER_COUNT = 24;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "catalog" });
  return {
    title: t("bestsellers.title"),
    description: t("bestsellers.description", { days: BESTSELLER_WINDOW_DAYS }),
    alternates: localeAlternates(SHOP_ROUTES.bestsellers, locale),
  };
}

/**
 * Bestseller ausschliesslich aus bezahlten Bestellungen der letzten 90 Tage. Ohne Verkaeufe gibt es die
 * Seite nicht (404) - es wird keine Liste erfunden oder mit anderen Produkten aufgefuellt.
 */
export default async function BestsellersPage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, items] = await Promise.all([getTranslations({ locale, namespace: "catalog" }), listBestsellers({ locale, limit: BESTSELLER_COUNT })]);
  if (items.length === 0) notFound();

  return (
    <Container className="flex flex-col gap-8 py-8 sm:py-12">
      <SectionHeading as="h1" title={t("bestsellers.title")} description={t("bestsellers.description", { days: BESTSELLER_WINDOW_DAYS })} />
      <ProductGrid products={items} headingLevel="h2" priorityCount={4} label={t("bestsellers.title")} />
    </Container>
  );
}
