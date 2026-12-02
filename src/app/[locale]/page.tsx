import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PackageOpen } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Image from "next/image";
import { BrandLogo } from "@/components/brand/logo";
import { isBrandName } from "@/components/brand/geometry";
import { cn } from "@/lib/ui/cn";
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

/** Lage der (bis zu drei) Produktbilder im Hero: gestaffelt, leicht ueberlappend. */
const HERO_FRAMES = [
  "top-0 right-6 h-[22rem] w-[17rem] rotate-[2deg]",
  "bottom-0 left-0 h-[16rem] w-[13rem] -rotate-[3deg]",
  "bottom-10 right-0 h-[12rem] w-[10rem] rotate-[4deg]",
] as const;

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

  const brand = isBrandName(settings.shop.name);
  const heroImages = featured.items
    .filter((product) => product.imageUrl)
    .slice(0, HERO_FRAMES.length);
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
        className="brand-stage relative isolate overflow-hidden"
      >
        {/* Lichtgestaltung: ein weicher goldener Lichtkegel von oben und eine feine Horizontlinie wie im Logo. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(55%_60%_at_50%_-8%,rgb(212_175_55/0.16),transparent_70%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-32 bg-gradient-to-b from-transparent to-background"
        />
        <Container
          className={cn(
            "relative grid min-h-[min(46rem,82svh)] items-center gap-12 py-section",
            heroImages.length > 0 && "lg:grid-cols-[1.1fr_1fr]",
          )}
        >
          <div
            className={cn(
              "flex flex-col gap-7",
              heroImages.length > 0
                ? "items-center text-center lg:items-start lg:text-left"
                : "items-center text-center",
            )}
          >
            <h1 id="hero-heading" className="animate-fade-in">
              {brand ? (
                <BrandLogo
                  name={settings.shop.name}
                  variant="full"
                  size="lg"
                  priority
                  className={cn(
                    "[&_img]:w-60 sm:[&_img]:w-80 lg:[&_img]:w-[22rem]",
                    heroImages.length > 0
                      ? "items-center lg:items-start"
                      : "items-center",
                  )}
                />
              ) : (
                <span className="font-display text-5xl font-medium tracking-display text-foreground sm:text-7xl">
                  {settings.shop.name}
                </span>
              )}
            </h1>
            <div className="flex animate-slide-up flex-col gap-3">
              <p className="font-display text-2xl leading-tight font-medium tracking-display text-balance text-foreground sm:text-4xl">
                {t("hero.headline")}
              </p>
              <p className="text-base tracking-wide text-muted-foreground sm:text-lg">
                {t("hero.subline")}
              </p>
            </div>
            {hasProducts ? (
              <div className="mt-1 flex animate-slide-up flex-wrap items-center justify-center gap-3 lg:justify-start">
                <a
                  href={hasFeatured ? "#featured" : "#latest"}
                  className={cn(
                    buttonVariants({ size: "lg" }),
                    "gold-sheen px-8",
                  )}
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
          {heroImages.length > 0 ? (
            // Echte Produktbilder der hervorgehobenen Produkte (keine Stockfotos, keine Platzhalter).
            <div
              aria-hidden="true"
              className="relative hidden h-[30rem] animate-fade-in lg:block"
            >
              {heroImages.map((product, index) => (
                <div
                  key={product.id}
                  className={cn(
                    "absolute overflow-hidden rounded-2xl border border-border bg-surface shadow-xl",
                    HERO_FRAMES[index],
                  )}
                >
                  <Image
                    src={product.imageUrl as string}
                    alt=""
                    fill
                    priority={index === 0}
                    sizes="(min-width: 1024px) 22rem, 0px"
                    className="object-cover"
                  />
                </div>
              ))}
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
