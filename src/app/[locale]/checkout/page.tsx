import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ShoppingBag } from "lucide-react";
import type { CountryOption } from "@/components/shop/checkout/address-fields";
import { CheckoutForm, type SavedAddressOption } from "@/components/shop/checkout/checkout-form";
import { EMPTY_ADDRESS, type CheckoutAddressValues, type CheckoutFormValues } from "@/components/shop/checkout/schema";
import { currentVerifiedUser, readCartToken } from "@/components/shop/checkout/server";
import { toQuoteView, type QuoteView } from "@/components/shop/checkout/totals";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Container, EmptyState, SectionHeading } from "@/components/ui/layout";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { countryName, EU_COUNTRIES, type Locale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { listAddresses, type Address } from "@/server/auth";
import { getCart, quoteCheckout } from "@/server/checkout";
import type { CartView } from "@/server/contracts";
import { isStripeConfigured } from "@/server/payments";
import { getSettings } from "@/server/settings";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cancelled?: string | string[] }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "checkout" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

/** Land, das am ehesten zur Sprache des Besuchers passt (nur als Vorauswahl). */
const LOCALE_COUNTRY: Partial<Record<Locale, string>> = { it: "IT", de: "DE", fr: "FR", es: "ES" };

function countryOptions(codes: readonly string[], locale: Locale): CountryOption[] {
  return [...new Set(codes.map((code) => code.toUpperCase()))]
    .map((code) => ({ code, name: countryName(code, locale) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

function addressValues(address: Address): CheckoutAddressValues {
  return {
    name: address.name,
    company: address.company ?? "",
    line1: address.line1,
    line2: address.line2 ?? "",
    postalCode: address.postalCode,
    city: address.city,
    province: address.province ?? "",
    country: address.country.toUpperCase(),
    phone: address.phone ?? "",
  };
}

function savedAddressOption(address: Address, locale: Locale): SavedAddressOption {
  const label = [address.name, address.company, address.line1, `${address.postalCode} ${address.city}`, countryName(address.country, locale)]
    .filter((part) => part && part.trim() !== "")
    .join(", ");
  return {
    id: address.id,
    label,
    address: addressValues(address),
    vatNumber: address.vatNumber ?? "",
    codiceFiscale: address.codiceFiscale ?? "",
    sdiCode: address.sdiCode ?? "",
    pec: address.pec ?? "",
  };
}

/** Vorschau ohne Versand und Steuer - Rueckfall, falls die Berechnung fuer das vorgewaehlte Land scheitert. */
function cartOnlyQuote(cart: CartView): QuoteView {
  return toQuoteView({ cart, shippingOptions: [], selectedShipping: null, tax: null, totalCents: null });
}

async function initialQuote(cartToken: string, cart: CartView, locale: Locale, country: string): Promise<QuoteView> {
  if (country === "") return cartOnlyQuote(cart);
  try {
    const base = { cartToken, locale, shipToCountry: country, customerType: "b2c" as const };
    const first = await quoteCheckout({ ...base, shippingRateId: null });
    const preselected = first.shippingOptions[0];
    if (!preselected) return toQuoteView(first);
    return toQuoteView(await quoteCheckout({ ...base, shippingRateId: preselected.rateId }));
  } catch (error) {
    console.error("[checkout] Vorschau fuer das vorgewaehlte Land fehlgeschlagen:", error);
    return cartOnlyQuote(cart);
  }
}

/** Kasse. Liest Warenkorb-Cookie und Sitzung und ist damit immer dynamisch. */
export default async function CheckoutPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, query, cartToken] = await Promise.all([getTranslations({ locale, namespace: "checkout" }), searchParams, readCartToken()]);
  const cancelledRaw = Array.isArray(query.cancelled) ? query.cancelled[0] : query.cancelled;
  // Nur als Text anzeigen; auf ein plausibles Format begrenzen.
  const cancelledNumber = cancelledRaw && /^[A-Za-z0-9-]{1,40}$/.test(cancelledRaw) ? cancelledRaw.toUpperCase() : null;

  const cart = cartToken ? await getCart(cartToken, locale) : null;

  if (!cartToken || !cart || cart.lines.length === 0) {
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

  const [settings, user] = await Promise.all([getSettings(), currentVerifiedUser()]);
  const addresses = user ? await listAddresses(user.id) : [];
  const paymentAvailable = isStripeConfigured();

  const shipTo = settings.shop.shipToCountries.map((code) => code.toUpperCase());
  const shippingCountries = countryOptions(shipTo, locale);
  const billingCountries = countryOptions([...EU_COUNTRIES, ...shipTo], locale);

  // Vorauswahl: Standardadresse des Kontos, sonst das Land zur Sprache, sonst das einzige Lieferland.
  const defaultAddress = addresses.find((address) => shipTo.includes(address.country.toUpperCase())) ?? null;
  const localeCountry = LOCALE_COUNTRY[locale];
  const initialCountry =
    defaultAddress?.country.toUpperCase() ?? (localeCountry && shipTo.includes(localeCountry) ? localeCountry : shipTo.length === 1 ? (shipTo[0] ?? "") : "");

  const quote = await initialQuote(cartToken, cart, locale, initialCountry);

  const initialValues: CheckoutFormValues = {
    email: user?.email ?? "",
    customerType: "b2c",
    shipping: defaultAddress ? addressValues(defaultAddress) : { ...EMPTY_ADDRESS, name: user?.name ?? "", country: initialCountry },
    billingSameAsShipping: true,
    billing: { ...EMPTY_ADDRESS, country: initialCountry },
    vatNumber: "",
    codiceFiscale: "",
    sdiCode: "",
    pec: "",
    invoiceRequested: false,
    shippingRateId: quote.selectedShippingRateId ?? "",
    customerNote: "",
    // Pflicht-Checkbox ist nie vorangekreuzt.
    termsAccepted: false,
    // Freiwillige Werbeeinwilligung: ebenfalls nie vorangekreuzt.
    marketingConsent: false,
  };

  return (
    <Container className="py-section">
      <SectionHeading as="h1" title={t("title")} description={t("description")} />

      <div className="mt-8 flex flex-col gap-4">
        {cancelledNumber ? (
          <Alert tone="warning" title={t("cancelled.title")}>
            {t("cancelled.text", { number: cancelledNumber })}
          </Alert>
        ) : null}
        {paymentAvailable ? null : (
          <Alert tone="danger" title={t("paymentUnavailable.title")}>
            {t("paymentUnavailable.text")}
          </Alert>
        )}
      </div>

      <div className="mt-10">
        <CheckoutForm
          initialValues={initialValues}
          initialQuote={quote}
          shippingCountries={shippingCountries}
          billingCountries={billingCountries}
          savedAddresses={addresses.map((address) => savedAddressOption(address, locale))}
          signedIn={user !== null}
          paymentAvailable={paymentAvailable}
        />
      </div>
    </Container>
  );
}
