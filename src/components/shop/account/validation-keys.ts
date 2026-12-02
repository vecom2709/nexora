/**
 * Schluessel der Feldfehler aus den Server Actions. Die Actions liefern nur diese Schluessel;
 * die Formulare uebersetzen sie ueber den Namensraum "auth" (validation.<key>).
 */
export const VALIDATION_KEYS = [
  "invalid",
  "required",
  "too_long",
  "email_invalid",
  "password_too_short",
  "password_too_long",
  "password_mismatch",
  "code_invalid",
  "confirm_required",
  "postal_invalid",
  "country_invalid",
  "phone_invalid",
  "vat_invalid",
  "cf_invalid",
  "sdi_invalid",
] as const;

export type ValidationKey = (typeof VALIDATION_KEYS)[number];

export function isValidationKey(value: string): value is ValidationKey {
  return (VALIDATION_KEYS as readonly string[]).includes(value);
}
