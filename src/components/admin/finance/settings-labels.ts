import type { Locale } from "@/lib/countries";

export const LOCALE_LABELS: Record<Locale, string> = {
  it: "Italienisch",
  de: "Deutsch",
  en: "Englisch",
  fr: "Französisch",
  es: "Spanisch",
};

export const VAT_CLASS_LABELS: Record<string, string> = {
  standard: "Normalsatz",
  reduced: "Ermäßigter Satz",
  super_reduced: "Stark ermäßigter Satz",
  zero: "Nullsatz",
};

/** Events, die der Webhook dieses Shops verarbeitet (siehe dispatchEvent im Zahlungsmodul). */
export const STRIPE_WEBHOOK_EVENTS: { type: string; purpose: string }[] = [
  { type: "checkout.session.completed", purpose: "Zahlung abgeschlossen – Bestellung wird als bezahlt gebucht, Dokument ausgestellt" },
  { type: "checkout.session.async_payment_succeeded", purpose: "Verzögerte Zahlungsart (z. B. Lastschrift) erfolgreich" },
  { type: "checkout.session.async_payment_failed", purpose: "Verzögerte Zahlungsart fehlgeschlagen – Bestellung wird storniert" },
  { type: "checkout.session.expired", purpose: "Kasse abgelaufen – Bestellung wird storniert, Bestand freigegeben" },
  { type: "charge.refunded", purpose: "Erstattung (auch aus dem Stripe-Dashboard) – Gutschrift wird ausgestellt" },
  { type: "refund.created", purpose: "Erstattung angelegt – Status wird abgeglichen" },
  { type: "refund.updated", purpose: "Erstattung geändert – Status wird abgeglichen" },
  { type: "refund.failed", purpose: "Erstattung fehlgeschlagen – Status wird abgeglichen" },
  { type: "charge.refund.updated", purpose: "Erstattung geändert (ältere API-Versionen)" },
  { type: "charge.dispute.created", purpose: "Rückbuchung/Streitfall eröffnet – Systemmeldung an die Verwaltung" },
];

export const STRIPE_WEBHOOK_PATH = "/api/stripe/webhook";
