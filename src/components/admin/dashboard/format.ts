import { formatMoney } from "@/lib/money";

/**
 * Anzeigeformate der Verwaltungsseiten Dashboard, Control Center, Stripe, Bank, Statistik (Deutsch/Italienisch).
 * Unbekannte Werte (null) erscheinen als uebergebener Text "unbekannt" - nie als 0.
 */

export type AdminLang = "de" | "it";

const TIME_ZONE = "Europe/Rome";

export function money(cents: number | null | undefined, lang: AdminLang, unknown: string): string {
  return cents === null || cents === undefined ? unknown : formatMoney(cents, lang);
}

export function moneySigned(cents: number, lang: AdminLang): string {
  const text = formatMoney(cents, lang);
  return cents > 0 ? `+${text}` : text;
}

export function dateTime(value: Date | string | null | undefined, lang: AdminLang, fallback = "–"): string {
  if (!value) return fallback;
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return fallback;
  return new Intl.DateTimeFormat(lang === "it" ? "it-IT" : "de-DE", { dateStyle: "short", timeStyle: "short", timeZone: TIME_ZONE }).format(d);
}

export function dateOnly(value: Date | string | null | undefined, lang: AdminLang, fallback = "–"): string {
  if (!value) return fallback;
  // "YYYY-MM-DD" (Kalendertag) ohne Zeitzonenverschiebung darstellen.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-");
    return lang === "it" ? `${d}/${m}/${y}` : `${d}.${m}.${y}`;
  }
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return fallback;
  return new Intl.DateTimeFormat(lang === "it" ? "it-IT" : "de-DE", { dateStyle: "short", timeZone: TIME_ZONE }).format(d);
}

export function integer(value: number, lang: AdminLang): string {
  return new Intl.NumberFormat(lang === "it" ? "it-IT" : "de-DE").format(value);
}

/** Basispunkte als Prozent, z. B. 1250 -> "12,5 %". null -> unknown. */
export function percentBp(bp: number | null, lang: AdminLang, unknown: string): string {
  if (bp === null) return unknown;
  return new Intl.NumberFormat(lang === "it" ? "it-IT" : "de-DE", { style: "percent", maximumFractionDigits: 1 }).format(bp / 10_000);
}

/** Cent als Dezimaltext fuer Eingabefelder ("1234,50" bzw. leer bei 0). */
export function centsToInput(cents: number): string {
  if (cents === 0) return "";
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/** Erstes Element eines Suchparameters. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Seitenzahl aus dem Suchparameter (>= 1). */
export function pageParam(value: string | string[] | undefined): number {
  const n = Number(firstParam(value));
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}
