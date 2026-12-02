/** Hilfen fuer Filter/Suche/Paginierung ueber searchParams (Next 16: Promise). */
import { addDays, isDateString, startOfBusinessDay } from "@/components/admin/commerce/lib/dates";

export type RawSearchParams = Record<string, string | string[] | undefined>;

/** Erster Wert eines Parameters, getrimmt; leer = undefined. */
export function param(params: RawSearchParams, key: string): string | undefined {
  const raw = params[key];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value ? value.slice(0, 200) : undefined;
}

/** Wert nur, wenn er in der erlaubten Liste steht. */
export function enumParam<T extends string>(params: RawSearchParams, key: string, allowed: readonly T[]): T | undefined {
  const value = param(params, key);
  return value !== undefined && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

export function pageParam(params: RawSearchParams, key = "page"): number {
  const raw = param(params, key) ?? "1";
  if (!/^\d{1,6}$/.test(raw)) return 1;
  const value = Number.parseInt(raw, 10);
  return value >= 1 ? value : 1;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function uuidParam(params: RawSearchParams, key: string): string | undefined {
  const value = param(params, key);
  return isUuid(value) ? value : undefined;
}

/**
 * Datum aus <input type="date"> (JJJJ-MM-TT) als Kalendertag am Unternehmenssitz (Europe/Rome), wie auf der
 * Bestellliste: "start" = 00:00 Ortszeit des Tages, "end" = letzte Millisekunde des Tages (00:00 Ortszeit des
 * Folgetags minus 1 ms), damit der genannte Tag bei einem inklusiven Vergleich (<=) vollstaendig enthalten ist.
 */
export function dateParam(params: RawSearchParams, key: string, edge: "start" | "end"): Date | undefined {
  const value = param(params, key);
  if (!value || !isDateString(value)) return undefined;
  return edge === "start" ? startOfBusinessDay(value) : new Date(startOfBusinessDay(addDays(value, 1)).getTime() - 1);
}

/** Baut eine Adresse mit Query; leere Werte und Seite 1 entfallen. */
export function buildHref(path: string, query: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (key === "page" && Number(value) <= 1) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `${path}?${text}` : path;
}
