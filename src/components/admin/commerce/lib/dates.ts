/**
 * Datums-Hilfen der Verwaltung. Alle Eingaben und Anzeigen laufen in der Zeitzone des Unternehmenssitzes
 * (Europe/Rome) - unabhaengig davon, in welcher Zeitzone der Server laeuft.
 */
export const BUSINESS_TIME_ZONE = "Europe/Rome";
const DAY_MS = 86_400_000;

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function zonedParts(at: Date): Parts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { year: part("year"), month: part("month"), day: part("day"), hour: part("hour"), minute: part("minute"), second: part("second") };
}

/** Abstand der Ortszeit zu UTC in Millisekunden (Sommerzeit: +2 h, Winterzeit: +1 h). */
function offsetMs(at: Date): number {
  const p = zonedParts(at);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

const pad = (n: number, length = 2) => String(n).padStart(length, "0");

/** Kalendertag (YYYY-MM-DD) am Unternehmenssitz. */
export function businessDateOf(at: Date): string {
  const p = zonedParts(at);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** true fuer ein gueltiges Kalenderdatum im Format YYYY-MM-DD. */
export function isDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/**
 * Wandelt eine Ortszeit ("YYYY-MM-DDTHH:mm", wie sie <input type="datetime-local"> liefert) in den
 * UTC-Zeitpunkt. Liefert null bei ungueltiger Eingabe.
 */
export function zonedDateTimeToUtc(local: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((v) => Number(v ?? 0)) as [number, number, number, number, number, number];
  if (!isDateString(`${pad(year, 4)}-${pad(month)}-${pad(day)}`) || hour > 23 || minute > 59 || second > 59) return null;
  const naive = Date.UTC(year, month - 1, day, hour, minute, second);
  // Zwei Schritte, damit der Versatz zum Ergebniszeitpunkt passt (Umstellung Sommer-/Winterzeit).
  const first = naive - offsetMs(new Date(naive));
  return new Date(naive - offsetMs(new Date(first)));
}

/** Beginn (00:00 Ortszeit) eines Kalendertags als UTC-Zeitpunkt. */
export function startOfBusinessDay(date: string): Date {
  const result = zonedDateTimeToUtc(`${date}T00:00`);
  if (!result) throw new Error(`Ungueltiges Datum: "${date}"`);
  return result;
}

/** Kalendertag um `days` verschieben (reine Datumsrechnung). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Wert fuer <input type="datetime-local"> in Ortszeit. */
export function toDateTimeLocalValue(at: Date | null | undefined): string {
  if (!at) return "";
  const p = zonedParts(at);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

const dateTimeFormat = new Intl.DateTimeFormat("de-DE", { timeZone: BUSINESS_TIME_ZONE, dateStyle: "medium", timeStyle: "short" });
const dateFormat = new Intl.DateTimeFormat("de-DE", { timeZone: BUSINESS_TIME_ZONE, dateStyle: "medium" });

export function formatDateTime(at: Date | null | undefined): string {
  return at ? dateTimeFormat.format(at) : "–";
}

export function formatDate(at: Date | null | undefined): string {
  return at ? dateFormat.format(at) : "–";
}

/* ------------------------------------------------------------------ */
/* Zeitraeume der Uebersicht                                           */
/* ------------------------------------------------------------------ */

export const DASHBOARD_RANGES = ["today", "7", "30", "90", "year"] as const;
export type DashboardRangeKey = (typeof DASHBOARD_RANGES)[number];

export const DASHBOARD_RANGE_LABELS: Record<DashboardRangeKey, string> = {
  today: "Heute",
  "7": "7 Tage",
  "30": "30 Tage",
  "90": "90 Tage",
  year: "Dieses Jahr",
};

export function parseDashboardRange(value: string | undefined): DashboardRangeKey {
  return (DASHBOARD_RANGES as readonly string[]).includes(value ?? "") ? (value as DashboardRangeKey) : "30";
}

/**
 * Zeitraum [from, to) in ganzen Kalendertagen am Unternehmenssitz; `to` ist der Beginn des Folgetags,
 * damit der laufende Tag vollstaendig enthalten ist.
 */
export function dashboardRange(key: DashboardRangeKey, now: Date): { from: Date; to: Date; days: number } {
  const today = businessDateOf(now);
  const days = key === "today" ? 1 : key === "year" ? 0 : Number(key);
  const first = key === "year" ? `${today.slice(0, 4)}-01-01` : addDays(today, -(days - 1));
  const from = startOfBusinessDay(first);
  const to = startOfBusinessDay(addDays(today, 1));
  const count = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS) + 1;
  return { from, to, days: count };
}

/** "2026-11-30" -> "30.11." (Achsenbeschriftung). */
export function shortDayLabel(date: string): string {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}.`;
}

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

/** "2026-11" -> "Nov 2026". */
export function monthLabel(yearMonth: string): string {
  const month = MONTHS[Number(yearMonth.slice(5, 7)) - 1] ?? yearMonth.slice(5, 7);
  return `${month} ${yearMonth.slice(0, 4)}`;
}

/** Tagesreihe zu Monatssummen verdichten (fuer lange Zeitraeume). */
export function sumByMonth<T extends { date: string }>(series: readonly T[], valueOf: (row: T) => number): { label: string; value: number }[] {
  const months = new Map<string, number>();
  for (const row of series) {
    const key = row.date.slice(0, 7);
    months.set(key, (months.get(key) ?? 0) + valueOf(row));
  }
  return [...months.entries()].map(([key, value]) => ({ label: monthLabel(key), value }));
}
