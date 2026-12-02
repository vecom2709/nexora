import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PackageOpen } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { NexoraFullLogo } from "@/components/brand/logo";
import { isNexoraName } from "@/components/brand/geometry";
import { CategoryGrid } from "@/components/shop/catalog/category-grid";
import { loadCategories } from "@/components/shop/catalog/data";
import { ProductGrid } from "@/components/shop/catalog/product-card";
import { TrustBar } from "@/components/shop/catalog/trust-bar";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import {
  BESTSELLER_WINDOW_DAYS,
  listBestsellers,
  listProducts,
} from "@/server/catalog";
import { getSettings } from "@/server/settings";

type PageProps = { params: Promise<{ locale: string }> };

/** Katalog, Bestand und Einstellungen aendern sich laufend: nie statisch zwischenspeichern. */
export const dynamic = "force-dynamic";

const FEATURED_COUNT = 4;
const LATEST_COUNT = 8;
const BESTSELLER_COUNT = 4;
const OFFERS_COUNT = 4;

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "home" });
  return {
    description: t("meta.description"),
    alternates: localeAlternates(SHOP_ROUTES.home, locale),
  };
}

export default async function HomePage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, settings, featured, latest, categories, bestsellers, offers] =
    await Promise.all([
      getTranslations({ locale, namespace: "home" }),
      getSettings(),
      listProducts({
        locale,
        featured: true,
        sort: "newest",
        pageSize: FEATURED_COUNT,
      }),
      listProducts({ locale, sort: "newest", pageSize: LATEST_COUNT }),
      loadCategories(locale),
      // Nur aus echten bezahlten Bestellungen der letzten 90 Tage; ohne Verkaeufe entfaellt der Abschnitt.
      listBestsellers({ locale, limit: BESTSELLER_COUNT }),
      listProducts({
        locale,
        onSale: true,
        sort: "newest",
        pageSize: OFFERS_COUNT,
      }),
    ]);

  const topCategories = categories.filter(
    (category) => category.parentId === null,
  );
  const hasProducts = latest.total > 0;
  const hasFeatured = featured.items.length > 0;
  const hasCategories = topCategories.length > 0;
  // Sind alle Produkte bereits unter den Empfehlungen zu sehen, waere "Neu im Shop" eine reine Wiederholung.
  const featuredIds = new Set(featured.items.map((product) => product.id));
  const showLatest =
    hasProducts &&
    !(
      hasFeatured &&
      latest.items.every((product) => featuredIds.has(product.id))
    );

  return (
    <>
      <section
        aria-labelledby="hero-heading"
        className="relative overflow-hidden border-b border-border"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-accent-soft/60 via-background to-background"
        />
        <Container className="relative grid items-center gap-10 py-section lg:grid-cols-[1fr_auto]">
          <div className="flex flex-col items-start gap-6">
            <p className="animate-fade-in text-xs font-semibold tracking-eyebrow text-accent uppercase">
              {t("hero.eyebrow")}
            </p>
            <h1
              id="hero-heading"
              className="max-w-3xl animate-slide-up font-display text-5xl leading-[1.05] font-medium tracking-display text-balance text-foreground sm:text-6xl lg:text-7xl"
            >
              {settings.shop.name}
            </h1>
            <p className="max-w-xl animate-slide-up text-lg leading-relaxed text-pretty text-muted-foreground sm:text-xl">
              {t("hero.text")}
            </p>
            {hasProducts ? (
              <div className="mt-2 flex animate-slide-up flex-wrap items-center gap-3">
                <a
                  href={hasFeatured ? "#featured" : "#latest"}
                  className={buttonVariants({ size: "lg" })}
                >
                  {t("hero.cta")}
                </a>
                {hasCategories ? (
                  <a
                    href="#categories"
                    className={buttonVariants({
                      variant: "outline",
                      size: "lg",
                    })}
                  >
                    {t("hero.categories")}
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
          {isNexoraName(settings.shop.name) ? (
            // Dekorativ (der Name steht in der Ueberschrift): das Firmenlogo als aufgelegte, leicht geneigte Plakette.
            <div aria-hidden="true" className="hidden animate-fade-in lg:block">
              <div className="logo-plaque rounded-3xl px-10 py-8 [transform:perspective(1200px)_rotateY(-10deg)_rotateX(4deg)]">
                <NexoraFullLogo className="w-72 xl:w-80" />
              </div>
            </div>
          ) : null}
        </Container>
      </section>

      {!hasProducts ? (
        <Container className="py-section">
          <EmptyState
            icon={<PackageOpen />}
            title={t("empty.title")}
            description={t("empty.text")}
            className="mx-auto max-w-2xl py-20"
          />
        </Container>
      ) : null}

      {hasFeatured ? (
        <Container
          as="section"
          id="featured"
          aria-labelledby="featured-heading"
          className="scroll-mt-20 py-section"
        >
          <SectionHeading
            id="featured-heading"
            eyebrow={t("featured.eyebrow")}
            title={t("featured.title")}
            description={t("featured.description")}
          />
          <ProductGrid
            products={featured.items}
            headingLevel="h3"
            priorityCount={FEATURED_COUNT}
            label={t("featured.title")}
            className="mt-10"
          />
        </Container>
      ) : null}

      {bestsellers.length > 0 ? (
        <Container
          as="section"
          id="bestsellers"
          aria-labelledby="bestsellers-heading"
          className="scroll-mt-20 py-section"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SectionHeading
              id="bestsellers-heading"
              title={t("bestsellers.title")}
              description={t("bestsellers.description", {
                days: BESTSELLER_WINDOW_DAYS,
              })}
            />
            <Link
              href={SHOP_ROUTES.bestsellers}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("bestsellers.all")}
            </Link>
          </div>
          <ProductGrid
            products={bestsellers}
            headingLevel="h3"
            label={t("bestsellers.title")}
            className="mt-10"
          />
        </Container>
      ) : null}

      {offers.total > 0 ? (
        <Container
          as="section"
          id="offers"
          aria-labelledby="offers-heading"
          className="scroll-mt-20 py-section"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SectionHeading
              id="offers-heading"
              title={t("offers.title")}
              description={t("offers.description")}
            />
            <Link
              href={SHOP_ROUTES.offers}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("offers.all", { count: offers.total })}
            </Link>
          </div>
          <ProductGrid
            products={offers.items}
            headingLevel="h3"
            label={t("offers.title")}
            className="mt-10"
          />
        </Container>
      ) : null}

      {hasProducts && hasCategories ? (
        <section
          id="categories"
          aria-labelledby="categories-heading"
          className="scroll-mt-20 border-y border-border bg-muted/40"
        >
          <Container className="py-section">
            <SectionHeading
              id="categories-heading"
              title={t("categories.title")}
              description={t("categories.description")}
            />
            <CategoryGrid
              categories={topCategories}
              headingLevel="h3"
              label={t("categories.title")}
              className="mt-10"
            />
          </Container>
        </section>
      ) : null}

      {showLatest ? (
        <Container
          as="section"
          id="latest"
          aria-labelledby="latest-heading"
          className="scroll-mt-20 py-section"
        >
          <SectionHeading
            id="latest-heading"
            title={t("latest.title")}
            description={t("latest.description")}
          />
          <ProductGrid
            products={latest.items}
            headingLevel="h3"
            priorityCount={hasFeatured ? 0 : 4}
            label={t("latest.title")}
            className="mt-10"
          />
        </Container>
      ) : null}

      <TrustBar
        withdrawalDays={settings.legal.withdrawalDays}
        shipToCountries={settings.shop.shipToCountries}
      />
    </>
  );
}
