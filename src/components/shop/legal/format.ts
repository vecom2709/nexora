import type { LegalShippingRate } from "./facts";

/** Gewicht in Gramm als "500 g" bzw. "2,5 kg" in der Schreibweise der Sprache. */
export function formatWeight(grams: number, locale: string): string {
  const useKilograms = grams >= 1000;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: useKilograms ? "kilogram" : "gram",
    unitDisplay: "short",
    maximumFractionDigits: 2,
  }).format(useKilograms ? grams / 1000 : grams);
}

/** Welche Formulierung die Gewichtsspanne eines Tarifs braucht (Schluessel unter shippingPayment.table). */
export type WeightLabel =
  | { key: "weightAny" }
  | { key: "weightUpTo"; max: number }
  | { key: "weightFrom"; min: number }
  | { key: "weightRange"; min: number; max: number };

export function weightLabel(rate: Pick<LegalShippingRate, "minWeightGrams" | "maxWeightGrams">): WeightLabel {
  const min = rate.minWeightGrams;
  const max = rate.maxWeightGrams;
  if (max === null) return min > 0 ? { key: "weightFrom", min } : { key: "weightAny" };
  return min > 0 ? { key: "weightRange", min, max } : { key: "weightUpTo", max };
}

/** ISO-Datum ("2026-11-30") als ausgeschriebenes Datum der Sprache - unabhaengig von der Zeitzone des Servers. */
export function formatLegalDate(isoDate: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${isoDate}T00:00:00Z`));
}

/** Laendercodes nach dem Laendernamen der Sprache sortieren. */
export function sortCountries(codes: string[], locale: string, nameOf: (code: string, locale: string) => string): { code: string; name: string }[] {
  const collator = new Intl.Collator(locale);
  return codes.map((code) => ({ code, name: nameOf(code, locale) })).sort((a, b) => collator.compare(a.name, b.name));
}

/** Telefonnummer fuer tel:-Links (nur Ziffern und fuehrendes Plus). */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}
