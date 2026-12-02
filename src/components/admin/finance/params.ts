import { isIsoDate } from "./format";

/** Bereits aufgeloeste searchParams einer Seite. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** Erster Wert eines Parameters, getrimmt; leere Werte gelten als nicht gesetzt. */
export function first(params: SearchParams, key: string): string | undefined {
  const raw = params[key];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value ? value : undefined;
}

export function isoParam(params: SearchParams, key: string): string | undefined {
  const value = first(params, key);
  return value && isIsoDate(value) ? value : undefined;
}

export function enumParam<T extends string>(params: SearchParams, key: string, allowed: readonly T[]): T | undefined {
  const value = first(params, key);
  return value !== undefined && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

export function intParam(params: SearchParams, key: string, min: number, max: number): number | undefined {
  const value = first(params, key);
  if (value === undefined || !/^\d{1,9}$/.test(value)) return undefined;
  const n = Number(value);
  return n >= min && n <= max ? n : undefined;
}

export function pageParam(params: SearchParams): number {
  return intParam(params, "page", 1, 1_000_000) ?? 1;
}

/** Suchtext, auf die von den Modulen erlaubte Laenge begrenzt. */
export function searchParam(params: SearchParams, key = "q"): string | undefined {
  return first(params, key)?.slice(0, 100);
}

export type Period = { from: string; to: string; invalid: boolean };

/**
 * Zeitraum aus ?from=&to=. Fehlende Werte fallen auf den Standard zurueck. Ist ein Wert kein Datum oder liegt
 * from nach to, gilt der Standard und `invalid` ist gesetzt (die Seite zeigt dann einen Hinweis).
 */
export function periodParam(params: SearchParams, fallback: { from: string; to: string }): Period {
  const rawFrom = first(params, "from");
  const rawTo = first(params, "to");
  if ((rawFrom !== undefined && !isIsoDate(rawFrom)) || (rawTo !== undefined && !isIsoDate(rawTo))) {
    return { ...fallback, invalid: true };
  }
  const from = rawFrom ?? fallback.from;
  const to = rawTo ?? fallback.to;
  if (from > to) return { ...fallback, invalid: true };
  return { from, to, invalid: false };
}

/** Jahr aus ?year=; Standard ist das laufende Jahr. */
export function yearParam(params: SearchParams, fallback: number): number {
  return intParam(params, "year", 2000, 2200) ?? fallback;
}

/** URLSearchParams eines Route Handlers in dieselbe Form bringen. */
export function fromUrl(url: URL): SearchParams {
  const out: SearchParams = {};
  for (const [key, value] of url.searchParams) {
    if (out[key] === undefined) out[key] = value;
  }
  return out;
}
