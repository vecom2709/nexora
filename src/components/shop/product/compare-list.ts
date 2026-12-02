/**
 * Vergleichsliste im Browser (localStorage, hoechstens 4 Produkt-IDs). Reine Funktionen ohne React,
 * damit sie testbar sind; die Anbindung an React liegt in use-compare.ts.
 */
export const MAX_COMPARE = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Gespeicherten Wert lesen: nur gueltige, eindeutige IDs, hoechstens 4. Kaputte Werte ergeben eine leere Liste. */
export function parseCompareList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !UUID.test(entry)) continue;
    const id = entry.toLowerCase();
    if (!ids.includes(id)) ids.push(id);
    if (ids.length >= MAX_COMPARE) break;
  }
  return ids;
}

export type ToggleOutcome = { ids: string[]; added: boolean; removed: boolean; full: boolean };

/** Fuegt hinzu oder entfernt; eine volle Liste bleibt unveraendert (full = true). */
export function toggleCompareId(ids: readonly string[], productId: string): ToggleOutcome {
  const id = productId.toLowerCase();
  if (ids.includes(id)) return { ids: ids.filter((entry) => entry !== id), added: false, removed: true, full: false };
  if (!UUID.test(id)) return { ids: [...ids], added: false, removed: false, full: false };
  if (ids.length >= MAX_COMPARE) return { ids: [...ids], added: false, removed: false, full: true };
  return { ids: [...ids, id], added: true, removed: false, full: false };
}
