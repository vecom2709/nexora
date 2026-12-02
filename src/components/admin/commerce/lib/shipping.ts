import { EU_COUNTRIES, isEuCountry } from "@/lib/countries";
import { countryLabel } from "./labels";

export type CountryOption = { code: string; label: string; eu: boolean };

/**
 * Auswahl fuer Versandtarife: alle EU-Laender, dazu Codes, die ein bestehender Tarif bereits enthaelt
 * (damit beim Speichern nichts stillschweigend verloren geht). Sortiert nach deutschem Namen.
 */
export function shippingCountryOptions(existing: readonly string[] = []): CountryOption[] {
  const codes = new Set<string>([...EU_COUNTRIES, ...existing.map((code) => code.toUpperCase())]);
  return [...codes]
    .map((code) => ({ code, label: countryLabel(code), eu: isEuCountry(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, "de"));
}

/** true, wenn die Liste alle EU-Mitgliedstaaten enthaelt. */
export function coversAllEu(countries: readonly string[]): boolean {
  const set = new Set(countries.map((code) => code.toUpperCase()));
  return EU_COUNTRIES.every((code) => set.has(code));
}

/** Kurzfassung der Laenderliste fuer Tabellen: "Alle EU-Länder", "IT, DE, AT" oder "IT, DE, AT + 4 weitere". */
export function summarizeCountries(countries: readonly string[], max = 6): string {
  const codes = countries.map((code) => code.toUpperCase());
  if (coversAllEu(codes)) {
    const extra = codes.filter((code) => !isEuCountry(code));
    return extra.length > 0 ? `Alle EU-Länder + ${extra.join(", ")}` : "Alle EU-Länder";
  }
  if (codes.length <= max) return codes.join(", ");
  return `${codes.slice(0, max).join(", ")} + ${codes.length - max} weitere`;
}

/** "3–5 Tage" bzw. "3 Tage". */
export function deliveryTimeLabel(min: number, max: number): string {
  if (min === max) return `${min} ${min === 1 ? "Tag" : "Tage"}`;
  return `${min}–${max} Tage`;
}

/** Zustand eines Rabattcodes zum Zeitpunkt `now`. */
export type DiscountState = "active" | "inactive" | "scheduled" | "expired" | "exhausted";

export function discountState(
  code: { active: boolean; startsAt: Date | null; endsAt: Date | null; maxUses: number | null; usedCount: number },
  now: Date,
): DiscountState {
  if (!code.active) return "inactive";
  if (code.endsAt && code.endsAt.getTime() <= now.getTime()) return "expired";
  if (code.maxUses !== null && code.usedCount >= code.maxUses) return "exhausted";
  if (code.startsAt && code.startsAt.getTime() > now.getTime()) return "scheduled";
  return "active";
}

export const DISCOUNT_STATE_META: Record<DiscountState, { label: string; tone: "success" | "neutral" | "info" | "warning" }> = {
  active: { label: "Einlösbar", tone: "success" },
  inactive: { label: "Inaktiv", tone: "neutral" },
  scheduled: { label: "Geplant", tone: "info" },
  expired: { label: "Abgelaufen", tone: "warning" },
  exhausted: { label: "Aufgebraucht", tone: "warning" },
};
