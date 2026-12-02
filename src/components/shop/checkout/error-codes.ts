/**
 * Die Fachmodule melden feinere Fehlercodes, als der Namensraum "errors" uebersetzt. Die Server Actions
 * dieses Bereichs geben deshalb nur Codes zurueck, die entweder in "errors" (KNOWN_ERROR_CODES) oder in
 * "checkout" unter "errors.<code>" (CHECKOUT_ERROR_CODES) uebersetzt sind.
 */
const CODE_ALIASES: Readonly<Record<string, string>> = {
  validation_failed: "validation",
  invalid_input: "validation",
  // Warenkorb
  quantity_exceeds_stock: "out_of_stock",
  quantity_limit: "quantity_invalid",
  cart_item_not_found: "conflict",
  cart_changed: "conflict",
  // Rabattcodes
  discount_not_found: "discount_invalid",
  discount_inactive: "discount_invalid",
  discount_not_started: "discount_invalid",
  discount_exhausted: "discount_usage_limit",
  // Versand und Steuer
  shipping_rate_not_found: "shipping_rate_invalid",
  vat_number_invalid: "invalid_vat_number",
  // Zahlung
  stripe_live_not_confirmed: "stripe_not_configured",
  stripe_error: "payment_failed",
  stripe_session_without_url: "payment_failed",
  checkout_in_progress: "payment_failed",
  checkout_already_completed: "order_not_payable",
  invalid_access_token: "order_not_found",
  total_mismatch: "payment_failed",
  unsupported_currency: "payment_failed",
};

/** Codes mit eigener Uebersetzung im Namensraum "checkout" (errors.<code>). */
export const CHECKOUT_ERROR_CODES = [
  "order_total_too_low",
  "vat_number_required",
  "sdi_or_pec_required",
  "codice_fiscale_required",
] as const;
export type CheckoutErrorCode = (typeof CHECKOUT_ERROR_CODES)[number];

export function isCheckoutErrorCode(code: string): code is CheckoutErrorCode {
  return (CHECKOUT_ERROR_CODES as readonly string[]).includes(code);
}

/**
 * Fehlercode fuer eine vom Eingabeschema abgelehnte Menge (Warenkorb-Actions): "quantity_limit", wenn die
 * Hoechstmenge ueberschritten ist, sonst "quantity_invalid". null, wenn keine Pruefung die Menge betrifft -
 * dann bleibt es beim allgemeinen Validierungsfehler.
 */
export function cartQuantityErrorCode(issues: readonly { path: readonly PropertyKey[]; code: string }[]): "quantity_limit" | "quantity_invalid" | null {
  const quantityIssues = issues.filter((issue) => issue.path[0] === "quantity");
  if (quantityIssues.length === 0) return null;
  return quantityIssues.some((issue) => issue.code === "too_big") ? "quantity_limit" : "quantity_invalid";
}

/** Bildet einen Modul-Fehlercode auf einen uebersetzten Code ab (unbekannte Codes bleiben unveraendert). */
export function normalizeErrorCode(code: string): string {
  return CODE_ALIASES[code] ?? code;
}

/** Modul-Fehlercodes, die sich einem Formularfeld der Kasse zuordnen lassen (Feldpfad -> Meldungsschluessel). */
export const CODE_FIELD_ERRORS: Readonly<Record<string, { field: string; message: string }>> = {
  vat_number_required: { field: "vatNumber", message: "vatNumberRequired" },
  vat_number_invalid: { field: "vatNumber", message: "vatNumber" },
  sdi_or_pec_required: { field: "sdiCode", message: "sdiOrPecRequired" },
  codice_fiscale_required: { field: "codiceFiscale", message: "codiceFiscaleRequired" },
  country_not_supported: { field: "shipping.country", message: "countryNotSupported" },
  shipping_rate_invalid: { field: "shippingRateId", message: "shippingRequired" },
  shipping_rate_not_found: { field: "shippingRateId", message: "shippingRequired" },
  terms_required: { field: "termsAccepted", message: "termsRequired" },
};
