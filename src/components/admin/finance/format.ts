import { formatMoney, formatRate } from "@/lib/money";

/** Anzeigehilfen der Buchhaltungsseiten (Verwaltung: deutsch, Geschaeftstag in italienischer Zeit). */

const LOCALE = "de";
const ROME = "Europe/Rome";

export function money(cents: number): string {
  return formatMoney(cents, LOCALE);
}

export function rate(bp: number): string {
  return formatRate(bp, LOCALE);
}

/** Verhaeltnis zweier Betraege als Prozenttext; "–" wenn der Nenner 0 ist. Nur Anzeige, keine Geldrechnung. */
export function ratio(part: number, whole: number): string {
  if (whole === 0) return "–";
  return new Intl.NumberFormat(LOCALE, { style: "percent", maximumFractionDigits: 1 }).format(part / whole);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** true fuer ein existierendes Kalenderdatum im Format YYYY-MM-DD. */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * "YYYY-MM-DD" -> Date fuer die Module. 12:00 UTC liegt in Europe/Rome (UTC+1/+2) immer am selben Kalendertag,
 * die Module rechnen daraus wieder den Geschaeftstag.
 */
export function isoToDate(iso: string): Date {
  return new Date(`${iso}T12:00:00Z`);
}

const romeParts = new Intl.DateTimeFormat("en-CA", { timeZone: ROME, year: "numeric", month: "2-digit", day: "2-digit" });

/** Kalendertag in Europe/Rome als "YYYY-MM-DD". */
export function romeIsoDate(date: Date): string {
  return romeParts.format(date);
}

export function todayIso(now: Date = new Date()): string {
  return romeIsoDate(now);
}

export function currentYear(now: Date = new Date()): number {
  return Number(todayIso(now).slice(0, 4));
}

export function currentQuarter(now: Date = new Date()): number {
  return Math.floor((Number(todayIso(now).slice(5, 7)) - 1) / 3) + 1;
}

/** "YYYY-MM-DD" -> "TT.MM.JJJJ" ohne Zeitzonenverschiebung. */
export function formatDay(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  timeZone: ROME,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date);
}

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

/** "2026-03" -> "Mär 26"; "2026-Q1" -> "Q1 2026". */
export function periodLabel(period: string): string {
  const quarter = /^(\d{4})-Q([1-4])$/.exec(period);
  if (quarter) return `Q${quarter[2]} ${quarter[1]}`;
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (!month) return period;
  const name = MONTHS[Number(month[2]) - 1];
  return name ? `${name} ${String(month[1]).slice(2)}` : period;
}

/** Letzter Tag eines Monats (1-12) als ISO-Datum. */
export function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Baut "?a=1&b=2" aus den gesetzten Werten ("" wenn nichts gesetzt ist). */
export function queryString(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  invoice: "Rechnung",
  credit_note: "Gutschrift",
  receipt: "Zahlungsbeleg",
};

export const LEDGER_TYPE_LABELS: Record<string, string> = {
  sale: "Verkauf",
  refund: "Erstattung",
  stripe_fee: "Stripe-Gebühr",
  supplier_cost: "Wareneinsatz",
  shipping_cost: "Versandkosten",
  expense: "Ausgabe",
  tax_payment: "Steuerzahlung",
  payout: "Auszahlung",
  other: "Sonstiges",
};

export const TAX_TREATMENT_LABELS: Record<string, string> = {
  domestic: "Italienische IVA",
  origin_below_threshold: "Italienische IVA (unter EU-Schwelle)",
  oss: "OSS – IVA des Bestimmungslands",
  reverse_charge: "Reverse Charge (innergemeinschaftlich)",
  forfettario_no_vat: "Forfettario – ohne IVA",
  forfettario_oss: "Forfettario + OSS",
};

export const REGIME_LABELS: Record<string, string> = {
  forfettario: "Regime forfettario",
  ordinario: "Regime ordinario",
};

export function labelOf(map: Record<string, string>, key: string | null | undefined): string {
  if (!key) return "–";
  return map[key] ?? key;
}

/** Laendername auf Deutsch; unbekannte Codes bleiben unveraendert. */
export function countryLabel(code: string | null | undefined): string {
  if (!code) return "–";
  try {
    return new Intl.DisplayNames([LOCALE], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
