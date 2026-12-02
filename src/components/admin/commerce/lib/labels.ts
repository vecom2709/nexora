import { countryName, type Locale } from "@/lib/countries";
import { adminErrorMessage } from "@/lib/ui/errors";

/** Deutsche Meldungen fuer Fehlercodes der Module Katalog, Checkout, Bestellungen, Zahlung und Anmeldung. */
const COMMERCE_ERRORS: Record<string, string> = {
  validation_failed: "Die Eingaben sind unvollständig oder ungültig.",
  product_not_found: "Das Produkt wurde nicht gefunden.",
  variant_not_found: "Die Variante wurde nicht gefunden.",
  category_not_found: "Die Kategorie wurde nicht gefunden.",
  supplier_not_found: "Der Lieferant wurde nicht gefunden.",
  image_not_found: "Das Bild wurde nicht gefunden.",
  slug_taken: "Dieser Slug ist bereits vergeben.",
  sku_taken: "Diese SKU ist bereits vergeben.",
  too_many_images: "Je Produkt sind höchstens 50 Bilder möglich.",
  invalid_image_order: "Die Bildreihenfolge passt nicht mehr zum Produkt. Bitte die Seite neu laden.",
  stock_out_of_range: "Der Bestand liegt außerhalb des erlaubten Bereichs.",
  product_not_activatable: "Das Produkt kann noch nicht aktiviert werden. Die Voraussetzungen stehen unter „Status“.",
  product_requires_sellable_variant:
    "Ein aktives Produkt braucht mindestens eine aktive Variante mit Preis über 0. Bitte das Produkt zuerst deaktivieren.",
  category_has_children: "Die Kategorie hat Unterkategorien und kann nicht gelöscht werden.",
  category_cycle: "Eine Kategorie kann nicht unter sich selbst oder einer eigenen Unterkategorie liegen.",
  category_in_use: "Die Kategorie wird noch verwendet.",
  shipping_rate_not_found: "Der Versandtarif wurde nicht gefunden.",
  discount_code_not_found: "Der Rabattcode wurde nicht gefunden.",
  discount_code_exists: "Diesen Rabattcode gibt es bereits.",
  order_not_paid: "Zu dieser Bestellung liegt keine erfolgreiche Zahlung vor.",
  refund_required: "Eine bezahlte Bestellung muss vor dem Stornieren vollständig erstattet werden.",
  refund_exceeds_paid: "Der Betrag übersteigt den noch erstattbaren Betrag.",
  refund_create_failed: "Die Erstattung konnte nicht angelegt werden.",
  stripe_refund_failed: "Stripe hat die Erstattung abgelehnt.",
  stripe_error: "Stripe hat die Anfrage abgelehnt.",
  invalid_transition: "Dieser Statuswechsel ist für die Bestellung nicht erlaubt.",
  invoice_not_found: "Das Dokument wurde nicht gefunden.",
  invalid_totp: "Der Code ist nicht korrekt oder abgelaufen.",
  totp_not_enabled: "Für dieses Konto ist keine Zwei-Faktor-Anmeldung aktiv.",
  csrf_failed: "Die Anfrage konnte nicht bestätigt werden. Bitte die Seite neu laden.",
};

/** Meldung zu einem ActionResult-Code; unbekannte Codes fallen auf die allgemeinen Verwaltungstexte zurueck. */
export function commerceErrorMessage(code: string, message?: string): string {
  return COMMERCE_ERRORS[code] ?? adminErrorMessage(code, message);
}

export const LOCALE_LABELS: Record<Locale, string> = {
  it: "Italienisch",
  de: "Deutsch",
  en: "Englisch",
  fr: "Französisch",
  es: "Spanisch",
};

export const VAT_CLASS_LABELS: Record<string, string> = {
  standard: "Regelsatz",
  reduced: "Ermäßigt",
  super_reduced: "Stark ermäßigt",
  zero: "Nullsatz",
};

export const TAX_TREATMENT_LABELS: Record<string, string> = {
  domestic: "Italienische IVA (Inland bzw. unter der OSS-Schwelle)",
  oss: "OSS – Umsatzsteuer des Bestimmungslandes",
  reverse_charge: "Reverse Charge (innergemeinschaftliche B2B-Lieferung, 0 %)",
  forfettario_no_vat: "Regime forfettario – ohne IVA-Ausweis",
  forfettario_oss: "Regime forfettario mit OSS – Umsatzsteuer des Bestimmungslandes",
  origin_below_threshold: "Italienische IVA (unter der OSS-Schwelle)",
};

export const TAX_REGIME_LABELS: Record<string, string> = { forfettario: "Forfettario", ordinario: "Ordinario" };

export const INVOICE_TYPE_LABELS: Record<string, string> = { invoice: "Rechnung", credit_note: "Gutschrift", receipt: "Zahlungsbeleg" };

export const SENT_VIA_LABELS: Record<string, string> = { email: "E-Mail", api: "Schnittstelle", manual: "Manuell" };

export const CUSTOMER_TYPE_LABELS: Record<string, string> = { b2c: "Privatkunde", b2b: "Geschäftskunde" };

/** "Italien (IT)". */
export function countryLabel(code: string): string {
  return `${countryName(code, "de")} (${code.toUpperCase()})`;
}
