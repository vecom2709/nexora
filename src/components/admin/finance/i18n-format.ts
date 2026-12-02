import { formatMoney, formatRate } from "@/lib/money";

/**
 * Anzeigeformate der zweisprachigen Finanz- und Steuerseiten (Verwaltungssprache de/it).
 * Geschaeftstage sind "YYYY-MM-DD" in italienischer Zeit; Datumsangaben werden ohne Zeitzonenverschiebung formatiert.
 */
export type AdminLang = "de" | "it";

const ROME = "Europe/Rome";

export function moneyIn(cents: number, lang: AdminLang): string {
  return formatMoney(cents, lang);
}

export function rateIn(bp: number, lang: AdminLang): string {
  return formatRate(bp, lang);
}

export function dayIn(iso: string, lang: AdminLang): string {
  const [y, m, d] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  return new Intl.DateTimeFormat(lang, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(utc);
}

export function dateTimeIn(date: Date, lang: AdminLang): string {
  return new Intl.DateTimeFormat(lang, { timeZone: ROME, dateStyle: "short", timeStyle: "short" }).format(date);
}

export function monthNameIn(month: number, lang: AdminLang): string {
  return new Intl.DateTimeFormat(lang, { timeZone: "UTC", month: "long" }).format(new Date(Date.UTC(2000, month - 1, 1)));
}

/** Bezeichnung eines Zeitabschnitts: "2026-03" -> "März 2026", "2026-W05" -> "KW 05/2026", "2026-03-04" -> Datum. */
export function bucketLabelIn(key: string, lang: AdminLang): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return dayIn(key, lang);
  const week = /^(\d{4})-W(\d{2})$/.exec(key);
  if (week) return `${lang === "it" ? "Sett." : "KW"} ${week[2]}/${week[1]}`;
  const month = /^(\d{4})-(\d{2})$/.exec(key);
  if (month) return `${monthNameIn(Number(month[2]), lang)} ${month[1]}`;
  return key;
}

/** Vorschlagszeitraeume relativ zum heutigen Geschaeftstag. */
export function presetRanges(today: string): { key: "thisMonth" | "lastMonth" | "thisQuarter" | "thisYear" | "lastYear"; from: string; to: string }[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  const last = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const qStart = Math.floor((month - 1) / 3) * 3 + 1;
  return [
    { key: "thisMonth", from: `${year}-${pad(month)}-01`, to: last(year, month) },
    { key: "lastMonth", from: `${prevYear}-${pad(prevMonth)}-01`, to: last(prevYear, prevMonth) },
    { key: "thisQuarter", from: `${year}-${pad(qStart)}-01`, to: last(year, qStart + 2) },
    { key: "thisYear", from: `${year}-01-01`, to: `${year}-12-31` },
    { key: "lastYear", from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
  ];
}

/** Eingabetext "1.234,56" / "-12,5" / "12.50" -> Cent (vorzeichenbehaftet), sonst null. */
export function parseSignedAmountToCents(input: string): number | null {
  const raw = input.trim().replace(/\s/g, "");
  if (raw === "") return null;
  const negative = raw.startsWith("-");
  const body = negative ? raw.slice(1) : raw.replace(/^\+/, "");
  let normalized = body;
  if (body.includes(",")) normalized = body.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const [whole = "0", fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}
