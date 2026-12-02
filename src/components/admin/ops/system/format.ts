/** Anzeigeformate der zweisprachigen Verwaltungsseiten (Deutsch/Italienisch, Zeitzone des Firmensitzes). */
export type AdminUiLocale = "de" | "it";

const TIME_ZONE = "Europe/Rome";
const TAG: Record<AdminUiLocale, string> = { de: "de-DE", it: "it-IT" };

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fmtDateTime(value: Date | string | null | undefined, locale: AdminUiLocale): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat(TAG[locale], { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE }).format(date) : "–";
}

export function fmtDate(value: Date | string | null | undefined, locale: AdminUiLocale): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat(TAG[locale], { dateStyle: "medium", timeZone: TIME_ZONE }).format(date) : "–";
}

export function fmtNumber(value: number, locale: AdminUiLocale): string {
  return new Intl.NumberFormat(TAG[locale]).format(value);
}

export function fmtBytes(bytes: number | null | undefined, locale: AdminUiLocale): string | null {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(TAG[locale], { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`;
}

/** Betrag in Cent als Euro-Text fuer Formularfelder ("12,50" bzw. "12,50"), leer bei null. */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return (cents / 100).toFixed(2).replace(".", ",");
}

/** Basispunkte als Prozenttext fuer Formularfelder ("12,5"), leer bei null. */
export function bpToInput(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "";
  return String(bp / 100).replace(".", ",");
}

export function fmtMoney(cents: number, locale: AdminUiLocale): string {
  return new Intl.NumberFormat(TAG[locale], { style: "currency", currency: "EUR" }).format(cents / 100);
}

export function fmtPercentBp(bp: number, locale: AdminUiLocale): string {
  return new Intl.NumberFormat(TAG[locale], { style: "percent", maximumFractionDigits: 2 }).format(bp / 10000);
}
