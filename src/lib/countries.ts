/** EU-Mitgliedstaaten (ISO 3166-1 alpha-2). Griechenland = GR (VIES/OSS verwenden "EL"). */
export const EU_COUNTRIES = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
] as const;
export type EuCountry = (typeof EU_COUNTRIES)[number];

export function isEuCountry(code: string): code is EuCountry {
  return (EU_COUNTRIES as readonly string[]).includes(code.toUpperCase());
}

export const SUPPORTED_LOCALES = ["it", "de", "en", "fr", "es"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "it";

export function isLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Laendername in der gewuenschten Sprache. */
export function countryName(code: string, locale: string = DEFAULT_LOCALE): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
