"use server";

import { redirect } from "next/navigation";
import { CODE_FIELD_ERRORS } from "@/components/shop/checkout/error-codes";
import {
  createCheckoutSchema,
  quoteInputSchema,
  withVatCountryPrefix,
  type CheckoutFormValues,
  type QuoteInput,
} from "@/components/shop/checkout/schema";
import { currentVerifiedUser, rateLimitByIp, readCartToken, requestLocale, runShopAction } from "@/components/shop/checkout/server";
import { toQuoteView, type QuoteView } from "@/components/shop/checkout/totals";
import { actionError, type ActionFailure, type ActionResult } from "@/lib/ui/action";
import { CHECKOUT_MARKETING_CONSENT_VERSION } from "@/components/shop/checkout/schema";
import { placeOrder, quoteCheckout, resolveCustomerLocale } from "@/server/checkout";
import { DomainError } from "@/server/contracts";
import { CANCEL_REASON_TIMEOUT, cancelUnpaidOrder } from "@/server/orders";
import { recordConsent } from "@/server/marketing";
import { createCheckoutSession, isStripeConfigured } from "@/server/payments";
import { getSettings } from "@/server/settings";

/**
 * Server Actions der Kasse. Eine Anmeldung ist nicht noetig (Gastbestellung); der Warenkorb gehoert dem
 * Inhaber des Cookies "cart". Vom Client kommen nur Adress- und Auswahldaten - Preise, Versandkosten,
 * Steuer und Summen berechnet das Checkout-Modul aus der Datenbank.
 */

/** Summenvorschau fuer Zielland, Versandart und Kundenart (wird vom Formular entprellt aufgerufen). */
export async function quoteCheckoutAction(input: QuoteInput): Promise<ActionResult<QuoteView>> {
  return runShopAction(async () => {
    await rateLimitByIp("checkout-quote", 90, 60);
    const data = quoteInputSchema.parse(input);
    const token = await readCartToken();
    if (!token) throw new DomainError("cart_not_found", "Kein Warenkorb-Cookie vorhanden");

    const business = data.customerType === "b2b" && data.vatNumber !== "";
    const quote = await quoteCheckout({
      cartToken: token,
      locale: await requestLocale(),
      shipToCountry: data.shipToCountry,
      shippingRateId: data.shippingRateId,
      customerType: data.customerType,
      // Wie bei der Bestellung: fehlt das Laenderpraefix, gilt das Rechnungsland (hier und serverseitig gleich).
      vatNumber: business ? withVatCountryPrefix(data.vatNumber, data.billingCountry) : null,
      billingCountry: data.billingCountry,
    });
    return toQuoteView(quote);
  });
}

/** Feldpfade des Checkout-Moduls ("shippingAddress.city") auf die Feldnamen des Formulars abbilden. */
function moduleFieldErrors(error: DomainError, billingSameAsShipping: boolean): Record<string, string[]> | null {
  const issues = error.details?.issues;
  if (!Array.isArray(issues)) return null;
  const out: Record<string, string[]> = {};
  for (const issue of issues) {
    const path = typeof issue === "object" && issue !== null && "path" in issue ? String((issue as { path: unknown }).path) : "";
    if (path === "") continue;
    const field = path
      .replace(/^shippingAddress\./, "shipping.")
      .replace(/^billingAddress\./, billingSameAsShipping ? "shipping." : "billing.");
    out[field] ??= ["invalid"];
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Legt die Bestellung an und leitet zur Zahlung bei Stripe weiter. Kehrt nur im Fehlerfall zurueck.
 * Bezahlt ist die Bestellung erst, wenn der Stripe-Webhook das meldet - hier wird nichts als bezahlt markiert.
 */
export async function placeOrderAction(input: CheckoutFormValues): Promise<ActionResult<never>> {
  const outcome = await runShopAction<{ url: string } | ActionFailure>(async () => {
    await rateLimitByIp("checkout-order", 8, 600);

    // Ohne Zahlungsanbieter keine Bestellung anlegen: sie koennte nie bezahlt werden und wuerde nur Bestand binden.
    if (!isStripeConfigured()) throw new DomainError("stripe_not_configured", "Stripe ist nicht konfiguriert");

    const settings = await getSettings();
    const data = createCheckoutSchema({ shipToCountries: settings.shop.shipToCountries }).parse(input);

    const cartToken = await readCartToken();
    if (!cartToken) throw new DomainError("cart_empty", "Kein Warenkorb vorhanden");
    const [user, requestedLocale] = await Promise.all([currentVerifiedUser(), requestLocale()]);
    // Im Kundenportal gewaehlte Sprache gilt fuer Bestellung, Belege und Mails; sonst die Sprache der Kasse.
    const locale = await resolveCustomerLocale(user?.id ?? null, requestedLocale);

    let placed: { orderId: string; orderNumber: string; accessToken: string };
    try {
      placed = await placeOrder({
        cartToken,
        email: data.email,
        locale,
        userId: user?.id ?? null,
        customerType: data.customerType,
        vatNumber: data.vatNumber,
        codiceFiscale: data.codiceFiscale,
        sdiCode: data.sdiCode,
        pec: data.pec,
        invoiceRequested: data.invoiceRequested,
        billingAddress: data.billingAddress,
        shippingAddress: data.shippingAddress,
        shippingRateId: data.shippingRateId,
        customerNote: data.customerNote,
        termsAccepted: true,
      });
    } catch (error) {
      if (error instanceof DomainError) {
        const mapped = CODE_FIELD_ERRORS[error.code];
        if (mapped) return actionError("validation", { fieldErrors: { [mapped.field]: [mapped.message] } });
        if (error.code === "validation_failed") {
          const fieldErrors = moduleFieldErrors(error, input?.billingSameAsShipping !== false);
          if (fieldErrors) return actionError("validation", { fieldErrors });
        }
      }
      throw error;
    }

    // Freiwillige Werbeeinwilligung (Double-Opt-in im Marketing-Modul). Scheitert sie, bleibt die Bestellung unberuehrt.
    if (data.marketingConsent) {
      try {
        await recordConsent({
          email: data.email,
          userId: user?.id ?? null,
          source: "checkout",
          locale,
          consentVersion: CHECKOUT_MARKETING_CONSENT_VERSION,
        });
      } catch (consentError) {
        console.error(`[checkout] Werbeeinwilligung zu ${placed.orderNumber} konnte nicht gespeichert werden:`, consentError);
      }
    }

    try {
      const session = await createCheckoutSession({ orderId: placed.orderId, accessToken: placed.accessToken });
      return { url: session.url };
    } catch (error) {
      // Ohne Zahlungsseite ist die Bestellung fuer den Kunden wertlos: sofort stornieren und Bestand freigeben.
      try {
        await cancelUnpaidOrder(placed.orderId, CANCEL_REASON_TIMEOUT);
      } catch (cancelError) {
        console.error(`[checkout] Bestellung ${placed.orderNumber} konnte nach fehlgeschlagener Zahlungssitzung nicht storniert werden:`, cancelError);
      }
      if (error instanceof DomainError) throw error;
      console.error(`[checkout] Zahlungssitzung fuer ${placed.orderNumber} fehlgeschlagen:`, error);
      throw new DomainError("payment_failed", "Zahlungssitzung konnte nicht erstellt werden");
    }
  });

  if (!outcome.ok) return outcome;
  if ("ok" in outcome.data) return outcome.data;
  // Ausserhalb von runAction: redirect() wirft und beendet die Action mit einer Weiterleitung zu Stripe.
  redirect(outcome.data.url);
}
