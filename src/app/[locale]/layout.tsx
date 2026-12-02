import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CookieNotice } from "@/components/layout/cookie-notice";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { SkipLink } from "@/components/layout/skip-link";
import { ChatWidget } from "@/components/shop/assistant/chat-widget";
import { currentWishlistOwner } from "@/components/shop/product/wishlist-owner";
import { ToastProvider } from "@/components/ui/toast";
import { localeAlternates } from "@/i18n/alternates";
import { routing } from "@/i18n/routing";
import { env } from "@/lib/env";
import { PATHNAME_HEADER } from "@/lib/ui/csp";
import { CART_COOKIE } from "@/lib/ui/routes";
import { loadOr, readTheme } from "@/lib/ui/server";
import { isBackofficeRole } from "@/lib/permissions";
import { getCurrentUser } from "@/server/auth";
import { listBestsellers, listCategories, listProducts } from "@/server/catalog";
import { getCart } from "@/server/checkout";
import { getSettings, shopSettingsSchema } from "@/server/settings";
import { countWishlistItems } from "@/server/wishlist";
import { metaDescriptionKey } from "./layout-meta";
import "@fontsource-variable/manrope";
import "@fontsource-variable/space-grotesk";
import "../globals.css";
import { BrandSplash } from "@/components/brand/splash";

type LayoutParams = { params: Promise<{ locale: string }> };

function loadSettings() {
  // Ohne Datenbank greifen die Standardwerte des Schemas - Kopf- und Fusszeile bleiben benutzbar.
  return loadOr("Einstellungen", getSettings, shopSettingsSchema.parse({}));
}

function baseUrl(): URL {
  try {
    return new URL(env().APP_URL);
  } catch {
    return new URL("http://localhost:3000");
  }
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Browserleiste in Deep Black (Navigation) - passend zur dunklen OMLIVO-Markendarstellung.
  themeColor: "#101010",
};

export async function generateMetadata({ params }: LayoutParams): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};

  const [t, settings, headerList] = await Promise.all([
    getTranslations({ locale, namespace: "common" }),
    loadSettings(),
    headers(),
  ]);
  const shopName = settings.shop.name;
  // Der Proxy reicht den angefragten Pfad durch; so stimmen die hreflang-Verweise auf jeder Seite.
  const pathname = headerList.get(PATHNAME_HEADER) ?? `/${locale}`;

  return {
    metadataBase: baseUrl(),
    title: { default: shopName, template: `%s · ${shopName}` },
    description: t(metaDescriptionKey(settings.shop.shipToCountries)),
    applicationName: shopName,
    alternates: localeAlternates(pathname, locale),
    openGraph: { type: "website", siteName: shopName, locale },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

export default async function LocaleLayout({ children, params }: LayoutParams & { children: ReactNode }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const cookieStore = await cookies();
  const cartToken = cookieStore.get(CART_COOKIE)?.value ?? null;

  const [t, theme, settings, categories, cartCount, user, wishlistCount, hasBestsellers, hasOffers] = await Promise.all([
    getTranslations({ locale, namespace: "common" }),
    readTheme(),
    loadSettings(),
    loadOr("Kategorien", () => listCategories(locale), []),
    // Ohne Warenkorb-Cookie gibt es nichts zu laden.
    cartToken ? loadOr("Warenkorb", async () => (await getCart(cartToken, locale))?.itemCount ?? 0, 0) : Promise.resolve(0),
    loadOr("Anmeldung", getCurrentUser, null),
    loadOr("Wunschliste", async () => countWishlistItems(await currentWishlistOwner()), 0),
    // Bestseller und Angebote erscheinen in der Navigation nur, wenn es tatsaechlich welche gibt.
    loadOr("Bestseller", async () => (await listBestsellers({ locale, limit: 1 })).length > 0, false),
    loadOr("Angebote", async () => (await listProducts({ locale, onSale: true, pageSize: 1 })).total > 0, false),
  ]);

  const topCategories = categories.filter((category) => category.parentId === null).map(({ slug, name }) => ({ slug, name }));

  return (
    <html lang={locale} data-theme={theme.attribute}>
      <body className="flex min-h-dvh flex-col">
        <NextIntlClientProvider>
          <ToastProvider regionLabel={t("a11y.notifications")} dismissLabel={t("a11y.dismiss")}>
            <BrandSplash shopName={settings.shop.name} />
            <SkipLink label={t("a11y.skipToContent")} />
            <Header
              shopName={settings.shop.name}
              categories={topCategories}
              cartCount={cartCount}
              wishlistCount={wishlistCount}
              discover={{ bestsellers: hasBestsellers, offers: hasOffers }}
              theme={theme.choice}
              backoffice={user !== null && isBackofficeRole(user.role)}
            />
            <main id="main" tabIndex={-1} className="flex-1 outline-none">
              {children}
            </main>
            <Footer
              shopName={settings.shop.name}
              company={settings.company}
              supportEmail={settings.shop.supportEmail}
              categories={topCategories}
              tax={{ regime: settings.tax.regime, pricesIncludeVat: settings.tax.pricesIncludeVat }}
              year={new Date().getFullYear()}
            />
            <CookieNotice />
            <ChatWidget signedIn={user !== null} />
          </ToastProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
