import type { Metadata } from "next";
import { notFound, unstable_rethrow } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { categoryTrail, decodeSlug, loadCategories, loadProduct, siteOrigin } from "@/components/shop/catalog/data";
import { JsonLd } from "@/components/shop/catalog/json-ld";
import { breadcrumbJsonLd, deliveryWindow, excerpt, productJsonLd, taxHint } from "@/components/shop/catalog/listing";
import { ProductGrid } from "@/components/shop/catalog/product-card";
import { ProductDescription } from "@/components/shop/catalog/product-description";
import { ProductGallery } from "@/components/shop/catalog/product-gallery";
import { ProductPurchase, type PurchaseVariant } from "@/components/shop/catalog/product-purchase";
import { publicShippingRates } from "@/components/shop/legal/facts";
import { CompareButton, WishlistButton } from "@/components/shop/product/product-actions";
import { RatingSummaryLine, ReviewsSection, SafetySection, ShippingSection, type ShippingRateView } from "@/components/shop/product/product-sections";
import { currentWishlistOwner } from "@/components/shop/product/wishlist-owner";
import { Container } from "@/components/ui/layout";
import { Breadcrumbs, type BreadcrumbItem } from "@/components/ui/navigation";
import { localeAlternates, localizedPath } from "@/i18n/alternates";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getProductShopDetails, listRelatedProducts, type ProductShopDetails } from "@/server/catalog";
import { listShippingRates, MAX_CART_QUANTITY } from "@/server/checkout";
import type { PublicReview, RatingSummary } from "@/server/contracts";
import { listPublishedReviews } from "@/server/reviews";
import { getSettings } from "@/server/settings";
import { getWishlistProductIds } from "@/server/wishlist";

type PageProps = { params: Promise<{ locale: string; slug: string }> };

/** Preis und Bestand muessen aktuell sein: nie statisch zwischenspeichern. */
export const dynamic = "force-dynamic";

const REVIEWS_SHOWN = 10;
const RELATED_COUNT = 4;

/**
 * Zusatzdaten (Versand, Bewertungen, verwandte Produkte, Merkliste) sind ergaenzend: scheitert eine Quelle,
 * entfaellt nur ihr Abschnitt, die Produktseite bleibt erreichbar.
 */
async function optional<T>(label: string, load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch (error) {
    unstable_rethrow(error);
    console.error(`[product] ${label} konnte nicht geladen werden:`, error);
    return fallback;
  }
}

type ShippingRateRow = Awaited<ReturnType<typeof listShippingRates>>[number];

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, slug: rawSlug } = await params;
  const slug = decodeSlug(rawSlug);
  if (!hasLocale(routing.locales, locale) || !slug) return {};
  const product = await loadProduct(slug, locale);
  if (!product) return {};

  const settings = await getSettings();
  const title = product.seoTitle?.trim() || product.name;
  const description = product.seoDescription?.trim() || excerpt(product.description);
  const path = SHOP_ROUTES.product(product.slug);

  return {
    title,
    description: description || undefined,
    alternates: localeAlternates(path, locale),
    openGraph: {
      type: "website",
      siteName: settings.shop.name,
      title,
      description: description || undefined,
      url: localizedPath(path, locale),
      locale,
      images: product.images.slice(0, 4).map((image) => ({ url: image.url, alt: image.alt ?? product.name })),
    },
  };
}

export default async function ProductPage({ params }: PageProps) {
  const { locale, slug: rawSlug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const slug = decodeSlug(rawSlug);
  if (!slug) notFound();
  const product = await loadProduct(slug, locale);
  if (!product) notFound();

  const emptyReviews: { items: PublicReview[]; total: number; summary: RatingSummary } = { items: [], total: 0, summary: { average: null, count: 0 } };
  const [t, nav, common, settings, categories, rates, details, reviews, related, wishlistIds] = await Promise.all([
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "nav" }),
    getTranslations({ locale, namespace: "common" }),
    getSettings(),
    loadCategories(locale),
    optional<ShippingRateRow[]>("Versandtarife", () => listShippingRates(), []),
    optional<ProductShopDetails | null>("Produktangaben", () => getProductShopDetails(product.id, locale), null),
    optional("Bewertungen", () => listPublishedReviews(product.id, { locale, pageSize: REVIEWS_SHOWN }), emptyReviews),
    optional("Verwandte Produkte", () => listRelatedProducts(product.id, locale, RELATED_COUNT), []),
    optional("Wunschliste", async () => getWishlistProductIds(await currentWishlistOwner()), new Set<string>()),
  ]);

  const leadTimeDays = details?.leadTimeDays ?? null;
  const shippingWindow = deliveryWindow(rates, settings.shop.shipToCountries);
  // Lieferzeit gesamt = Bearbeitung beim Lieferanten (falls bekannt) + Versanddauer.
  const delivery = shippingWindow ? { min: shippingWindow.min + (leadTimeDays ?? 0), max: shippingWindow.max + (leadTimeDays ?? 0) } : null;
  const shippingRates: ShippingRateView[] = publicShippingRates(rates, settings.shop.shipToCountries.map((code) => code.toUpperCase()));
  const weights = new Set(product.variants.map((variant) => variant.weightGrams));
  const singleWeight = weights.size === 1 ? ([...weights][0] ?? null) : null;

  const trail = categoryTrail(categories, product.categorySlug);
  const breadcrumbs: BreadcrumbItem[] = [
    { label: nav("home"), href: SHOP_ROUTES.home },
    ...trail.map((entry) => ({ label: entry.name, href: SHOP_ROUTES.category(entry.slug) })),
    { label: product.name },
  ];

  const origin = siteOrigin();
  const productUrl = `${origin}${localizedPath(SHOP_ROUTES.product(product.slug), locale)}`;
  const variants: PurchaseVariant[] = product.variants.map((variant) => ({
    id: variant.id,
    sku: variant.sku,
    title: variant.title,
    options: variant.options,
    priceCents: variant.priceCents,
    compareAtCents: variant.compareAtCents,
    stock: variant.stock,
    allowBackorder: variant.allowBackorder,
    available: variant.available,
  }));

  return (
    <Container as="article" className="flex flex-col gap-10 py-8 sm:py-12">
      <JsonLd
        data={productJsonLd({
          name: product.name,
          description: excerpt(product.description, 5000),
          url: productUrl,
          brand: product.brand,
          categoryName: product.categoryName,
          images: product.images.map((image) => image.url),
          currency: "EUR",
          vatIncluded: settings.tax.regime === "ordinario" ? settings.tax.pricesIncludeVat : null,
          variants: product.variants,
          // Nur mit mindestens einer veroeffentlichten Bewertung aus einem verifizierten Kauf.
          rating: reviews.summary,
        })}
      />
      <JsonLd
        data={breadcrumbJsonLd([
          { name: nav("home"), url: `${origin}${localizedPath(SHOP_ROUTES.home, locale)}` },
          ...trail.map((entry) => ({ name: entry.name, url: `${origin}${localizedPath(SHOP_ROUTES.category(entry.slug), locale)}` })),
          { name: product.name, url: productUrl },
        ])}
      />

      <Breadcrumbs items={breadcrumbs} label={common("a11y.breadcrumb")} linkComponent={Link} />

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        <ProductGallery images={product.images} productName={product.name} className="lg:sticky lg:top-24 lg:self-start" />

        <div className="flex min-w-0 flex-col gap-6">
          <header className="flex flex-col gap-2">
            {product.brand ? (
              <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">
                <span className="sr-only">{t("detail.brand")}: </span>
                {product.brand}
              </p>
            ) : null}
            <h1 className="font-display text-3xl leading-tight font-medium tracking-display text-balance text-foreground sm:text-4xl">
              {product.name}
            </h1>
            <RatingSummaryLine summary={reviews.summary} />
          </header>

          <ProductPurchase
            productName={product.name}
            variants={variants}
            taxHint={taxHint(settings.tax)}
            cartLimit={MAX_CART_QUANTITY}
            delivery={delivery}
          />

          <div className="flex flex-wrap gap-3 border-t border-border pt-5">
            <WishlistButton productId={product.id} productName={product.name} initialInWishlist={wishlistIds.has(product.id)} />
            <CompareButton productId={product.id} />
          </div>
        </div>
      </div>

      {product.description.trim() ? (
        <section aria-labelledby="description-heading" className="border-t border-border pt-10">
          <h2 id="description-heading" className="font-display text-2xl font-medium tracking-display text-foreground sm:text-3xl">
            {t("detail.description")}
          </h2>
          <ProductDescription text={product.description} className="mt-5 max-w-prose-wide" />
        </section>
      ) : null}

      <ShippingSection rates={shippingRates} leadTimeDays={leadTimeDays} weightGrams={singleWeight} />

      {details ? <SafetySection details={details} /> : null}

      <ReviewsSection summary={reviews.summary} reviews={reviews.items} total={reviews.total} />

      {related.length > 0 ? (
        <section aria-labelledby="related-heading" className="border-t border-border pt-10">
          <h2 id="related-heading" className="font-display text-2xl font-medium tracking-display text-foreground sm:text-3xl">
            {t("related.title")}
          </h2>
          <ProductGrid products={related} headingLevel="h3" label={t("related.title")} className="mt-6" />
        </section>
      ) : null}
    </Container>
  );
}
