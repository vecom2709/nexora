/**
 * Zeitrechnung des Control Centers, Cashflows und Bankabgleichs in der Zeitzone des Unternehmens (Europe/Rome).
 * Rein (ohne Server-Abhaengigkeiten), damit Tests und Oberflaeche sie direkt nutzen koennen.
 */

export const BUSINESS_TIME_ZONE = "Europe/Rome";

const DAY_MS = 86_400_000;

const partsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function zonedParts(date: Date): ZonedParts {
  const out: Record<string, number> = {};
  for (const part of partsFormatter.formatToParts(date)) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out.year ?? 1970,
    month: out.month ?? 1,
    day: out.day ?? 1,
    hour: out.hour ?? 0,
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}

/** Abstand der Zeitzone zu UTC in Millisekunden zum Zeitpunkt `instant`. */
function offsetAt(instant: number): number {
  const p = zonedParts(new Date(instant));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
}

/** UTC-Zeitpunkt von 00:00 Uhr (Europe/Rome) am Kalendertag year-month-day. */
export function zonedMidnight(year: number, month: number, day: number): Date {
  const guess = Date.UTC(year, month - 1, day);
  let result = guess - offsetAt(guess);
  // Sommer-/Winterzeit: Offset am Ergebnis erneut pruefen.
  const second = guess - offsetAt(result);
  if (second !== result) result = second;
  return new Date(result);
}

/** Kalendertag (Europe/Rome) als "YYYY-MM-DD". */
export function businessDayKey(date: Date): string {
  const p = zonedParts(date);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Monat (Europe/Rome) als "YYYY-MM". */
export function businessMonthKey(date: Date): string {
  return businessDayKey(date).slice(0, 7);
}

export function startOfBusinessDay(date: Date): Date {
  const p = zonedParts(date);
  return zonedMidnight(p.year, p.month, p.day);
}

export function startOfBusinessMonth(date: Date): Date {
  const p = zonedParts(date);
  return zonedMidnight(p.year, p.month, 1);
}

export function startOfBusinessYear(date: Date): Date {
  const p = zonedParts(date);
  return zonedMidnight(p.year, 1, 1);
}

/** Beginn des Folgetags (Europe/Rome). */
export function startOfNextBusinessDay(date: Date): Date {
  const p = zonedParts(date);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day) + DAY_MS);
  return zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/** Beginn des Folgemonats (Europe/Rome). */
export function startOfNextBusinessMonth(date: Date): Date {
  const p = zonedParts(date);
  return p.month === 12 ? zonedMidnight(p.year + 1, 1, 1) : zonedMidnight(p.year, p.month + 1, 1);
}

/** Kalendertag "YYYY-MM-DD" plus n Tage (rein kalendarisch, ohne Zeitzone). */
export function addDaysToKey(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const t = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + days * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

function weekdayOfKey(dayKey: string): number {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

export function isWeekendKey(dayKey: string): boolean {
  const wd = weekdayOfKey(dayKey);
  return wd === 0 || wd === 6;
}

/**
 * Anzahl der Werktage (Mo-Fr) zwischen zwei Kalendertagen, ohne Vorzeichen. Gleicher Tag = 0;
 * Freitag -> Montag = 1. Feiertage werden nicht beruecksichtigt (sie verlaengern das Fenster nur scheinbar).
 */
export function businessDaysBetween(a: string, b: string): number {
  if (a === b) return 0;
  const [from, to] = a < b ? [a, b] : [b, a];
  let count = 0;
  let cursor = from;
  // Obergrenze schuetzt vor Endlosschleifen bei ungueltigen Eingaben.
  for (let i = 0; i < 4000 && cursor < to; i++) {
    cursor = addDaysToKey(cursor, 1);
    if (!isWeekendKey(cursor)) count++;
  }
  return count;
}

/** Prueft "YYYY-MM-DD" auf ein gueltiges Kalenderdatum. */
export function isValidDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 0));
  return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d;
}
