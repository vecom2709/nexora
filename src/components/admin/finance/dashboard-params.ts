import { enumParam, periodParam, type SearchParams } from "./params";

export const GRANULARITIES = ["day", "week", "month", "year"] as const;
export type Granularity = (typeof GRANULARITIES)[number];

/** Hoechstzahl der Tage fuer die Tagesansicht (wie MAX_BUCKETS im Modul). */
export const MAX_DAYS = 400;

export type DashboardQuery = { from: string; to: string; granularity: Granularity; invalid: boolean };

const dayCount = (from: string, to: string): number =>
  Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000) + 1;

/**
 * Zeitraum und Ansicht des Finanzdashboards aus der Adresse (Seite und Export nutzen dieselbe Auswertung).
 * Standard: laufendes Jahr, Monatsansicht. Eine Tagesansicht ueber mehr als MAX_DAYS Tage gilt als ungueltig.
 */
export function dashboardQuery(params: SearchParams, today: string): DashboardQuery {
  const year = today.slice(0, 4);
  const fallback = { from: `${year}-01-01`, to: `${year}-12-31` };
  const period = periodParam(params, fallback);
  const granularity = enumParam(params, "view", GRANULARITIES) ?? "month";
  if (granularity === "day" && dayCount(period.from, period.to) > MAX_DAYS) {
    return { ...fallback, granularity: "month", invalid: true };
  }
  if (granularity === "week" && dayCount(period.from, period.to) > MAX_DAYS * 7) {
    return { ...fallback, granularity: "month", invalid: true };
  }
  return { from: period.from, to: period.to, granularity, invalid: period.invalid };
}
