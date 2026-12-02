import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ShoppingBag } from "lucide-react";
import { CartLineItem } from "@/components/shop/checkout/cart-line-item";
import { DiscountForm } from "@/components/shop/checkout/discount-form";
import { readCartToken } from "@/components/shop/checkout/server";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { Price } from "@/components/ui/price";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { formatMoney } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { getCart, MAX_CART_QUANTITY } from "@/server/checkout";

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "cart" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

/** Warenkorb. Liest das Cookie "cart" und ist damit immer dynamisch (kein Caching persoenlicher Inhalte). */
export default async function CartPage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, cart] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    readCartToken().then((token) => (token ? getCart(token, locale) : null)),
  ]);

  if (!cart || cart.lines.length === 0) {
    return (
      <Container className="py-section">
        <SectionHeading as="h1" title={t("title")} />
        <EmptyState
          className="mt-10"
          icon={<ShoppingBag />}
          title={t("empty.title")}
          description={t("empty.text")}
          action={
            <Button asChild size="lg">
              <Link href={SHOP_ROUTES.home}>{t("empty.action")}</Link>
            </Button>
          }
        />
      </Container>
    );
  }

  const unavailableCount = cart.lines.filter((line) => !line.available).length;
  const canCheckout = unavailableCount === 0 && cart.subtotalCents > 0;
  const totalCents = cart.subtotalCents - cart.discountCents;

  return (
    <Container className="py-section">
      <SectionHeading as="h1" title={t("title")} description={t("itemCount", { count: cart.itemCount })} />

      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-labelledby="cart-items-heading" className="min-w-0">
          <h2 id="cart-items-heading" className="sr-only">
            {t("itemsHeading")}
          </h2>
          {unavailableCount > 0 ? (
            <Alert tone="warning" title={t("unavailable.title")} className="mb-4">
              {t("unavailable.text", { count: unavailableCount })}
            </Alert>
          ) : null}
          <ul className="divide-y divide-border border-y border-border">
            {cart.lines.map((line) => (
              <CartLineItem
                key={line.variantId}
                cartLimit={MAX_CART_QUANTITY}
                line={{
                  variantId: line.variantId,
                  productSlug: line.productSlug,
                  name: line.name,
                  variantTitle: line.variantTitle,
                  imageUrl: line.imageUrl,
                  quantity: line.quantity,
                  unitPriceCents: line.unitPriceCents,
                  lineTotalCents: line.lineTotalCents,
                  available: line.available,
                  maxQuantity: line.maxQuantity,
                }}
              />
            ))}
          </ul>
          <p className="mt-6">
            <Link href={SHOP_ROUTES.home} className="rounded-xs text-sm text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover">
              {t("continueShopping")}
            </Link>
          </p>
        </section>

        <aside aria-labelledby="cart-summary-heading" className="lg:sticky lg:top-24 lg:self-start">
          <div className="flex flex-col gap-6 rounded-xl border border-border bg-surface p-6 shadow-xs">
            <h2 id="cart-summary-heading" className="font-display text-2xl font-medium tracking-display text-foreground">
              {t("summary.title")}
            </h2>

            <DiscountForm appliedCode={cart.discountCode} />

            <dl className="flex flex-col gap-3 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{t("summary.subtotal")}</dt>
                <dd className="font-medium text-foreground tabular-nums">
                  <Price cents={cart.subtotalCents} locale={locale} size="sm" />
                </dd>
              </div>
              {cart.discountCents > 0 ? (
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">{t("summary.discount", { code: cart.discountCode ?? "" })}</dt>
                  <dd className="font-medium text-success tabular-nums">{formatMoney(-cart.discountCents, locale)}</dd>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{t("summary.shipping")}</dt>
                <dd className="text-muted-foreground">{t("summary.shippingAtCheckout")}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-t border-border pt-4">
                <dt className="text-base font-semibold text-foreground">{t("summary.total")}</dt>
                <dd>
                  <Price cents={totalCents} locale={locale} size="lg" />
                </dd>
              </div>
            </dl>

            <p className="text-sm text-muted-foreground">{t("summary.note")}</p>

            {canCheckout ? (
              <Button asChild size="lg" fullWidth>
                <Link href={SHOP_ROUTES.checkout}>{t("checkout")}</Link>
              </Button>
            ) : (
              <div className="flex flex-col gap-2">
                <Button size="lg" fullWidth disabled aria-describedby="cart-checkout-blocked">
                  {t("checkout")}
                </Button>
                <p id="cart-checkout-blocked" className="text-sm text-muted-foreground">
                  {t("checkoutBlocked")}
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </Container>
  );
}
