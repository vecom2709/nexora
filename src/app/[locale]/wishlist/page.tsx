import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Heart, Trash2 } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProductCard } from "@/components/shop/catalog/product-card";
import { currentWishlistOwner } from "@/components/shop/product/wishlist-owner";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { localeAlternates } from "@/i18n/alternates";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getWishlist } from "@/server/wishlist";
import { removeWishlistItemFormAction } from "./actions";

type PageProps = { params: Promise<{ locale: string }> };

/** Persoenliche Liste: nie zwischenspeichern, nicht indexieren. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "wishlist" });
  return { title: t("page.title"), alternates: localeAlternates(SHOP_ROUTES.wishlist, locale), robots: { index: false, follow: false } };
}

export default async function WishlistPage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, owner] = await Promise.all([getTranslations({ locale, namespace: "wishlist" }), currentWishlistOwner()]);
  const wishlist = await getWishlist(owner, locale);
  const items = wishlist?.items ?? [];
  const guest = owner !== null && "token" in owner;

  return (
    <Container className="flex flex-col gap-8 py-8 sm:py-12">
      <SectionHeading as="h1" title={t("page.title")} description={items.length > 0 ? t("page.count", { count: items.length }) : undefined} />

      {guest || owner === null ? <p className="max-w-prose-wide text-sm text-muted-foreground">{t("page.guestHint")}</p> : null}

      {items.length === 0 ? (
        <EmptyState
          icon={<Heart />}
          title={t("page.empty.title")}
          description={t("page.empty.text")}
          action={
            <Button asChild variant="outline">
              <Link href={SHOP_ROUTES.home}>{t("page.empty.cta")}</Link>
            </Button>
          }
        />
      ) : (
        <ul aria-label={t("page.title")} className="grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4">
          {items.map((item, index) => (
            <li key={item.id} className="flex flex-col gap-3">
              <ProductCard product={item} headingLevel="h2" priority={index < 4} />
              <form action={removeWishlistItemFormAction}>
                <input type="hidden" name="productId" value={item.id} />
                <button
                  type="submit"
                  className="relative z-10 inline-flex min-h-10 items-center gap-1.5 rounded-md text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  {t("page.remove")}
                  <span className="sr-only">: {item.name}</span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </Container>
  );
}
