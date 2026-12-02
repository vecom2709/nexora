/**
 * Streichpreise nach der Omnibus-Richtlinie (EU 2019/2161; Art. 6a Preisangaben-RL 98/6/EG,
 * in Italien Art. 17-bis Codice del Consumo).
 *
 * Wird eine Preisermaessigung angezeigt (durchgestrichener Vorpreis, "Angebot", Rabatt-Badge), muss der Vorpreis
 * der NIEDRIGSTE Preis sein, den der Shop in den letzten 30 Tagen vor der Ermaessigung verlangt hat. Grundlage ist
 * die Tabelle price_history (ein Eintrag je tatsaechlicher Preisaenderung; Verwaltung, Preisautomatik, Feedimport,
 * Erstbefuellung bei der Migration).
 *
 * Regeln (konservativ, nichts wird geschaetzt):
 * - Beginn der Ermaessigung = Beginn der aktuellen Preisperiode, sofern der Preis davor hoeher war; sonst gilt now.
 * - Der Tiefstpreis wird nur ausgewiesen, wenn die Historie die vollen 30 Tage vor diesem Zeitpunkt abdeckt. Nach
 *   der Erstbefuellung ist das erst fuer Preissenkungen ab 30 Tagen danach der Fall; vorher kein Streichpreis.
 * - Weicht der letzte Historieneintrag vom aktuellen Preis ab (Aenderung ohne Historie), gilt nichts als belegt.
 * - Angezeigt wird als Referenz der belegte 30-Tage-Tiefstpreis, und nur, wenn der in der Verwaltung gesetzte
 *   Streichpreis genau diesem Wert entspricht und ueber dem aktuellen Preis liegt.
 */
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/db";
import { priceHistory, variants } from "@/db/schema";

export const OMNIBUS_WINDOW_DAYS = 30;
const WINDOW_MS = OMNIBUS_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export type PriceHistoryPoint = { priceCents: number; validFrom: Date };

/**
 * Belegter Tiefstpreis der 30 Tage vor Beginn der aktuellen Ermaessigung (bzw. vor `now`); null = nicht belegt.
 * `history` in beliebiger Reihenfolge; Eintraege nach `now` werden ignoriert.
 */
export function computeLowestPriorPrice(history: readonly PriceHistoryPoint[], currentPriceCents: number, now: Date): number | null {
  const points = history.filter((p) => p.validFrom.getTime() <= now.getTime()).sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime());
  const last = points.at(-1);
  if (!last || last.priceCents !== currentPriceCents) return null;

  // Beginn der aktuellen Preisperiode (aufeinanderfolgende Eintraege mit gleichem Preis zusammengefasst).
  let startIndex = points.length - 1;
  while (startIndex > 0 && points[startIndex - 1]?.priceCents === currentPriceCents) startIndex--;
  const periodStart = points[startIndex]?.validFrom ?? last.validFrom;
  const previous = startIndex > 0 ? points[startIndex - 1] : undefined;
  const reduced = previous !== undefined && previous.priceCents > currentPriceCents;

  const windowEnd = reduced ? periodStart.getTime() : now.getTime();
  const windowStart = windowEnd - WINDOW_MS;

  // Historie muss den Fensterbeginn abdecken (Eintrag, der zu windowStart bereits galt).
  let lowest: number | null = null;
  for (const p of points) {
    const t = p.validFrom.getTime();
    if (t <= windowStart) lowest = p.priceCents; // zuletzt gueltiger Preis bei Fensterbeginn
  }
  if (lowest === null) return null;
  for (const p of points) {
    const t = p.validFrom.getTime();
    if (t > windowStart && t < windowEnd && p.priceCents < lowest) lowest = p.priceCents;
  }
  return lowest;
}

/**
 * Belegter 30-Tage-Tiefstpreis je Variante (siehe computeLowestPriorPrice). Varianten ohne belastbare Historie
 * fehlen in der Ergebnis-Map.
 */
export async function lowestPriceLast30Days(variantIds: readonly string[], now: Date = new Date(), db?: DbOrTx): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const ids = [...new Set(variantIds)];
  if (ids.length === 0) return result;
  const conn = db ?? (await getDb());
  const [current, history] = await Promise.all([
    conn.select({ id: variants.id, priceCents: variants.priceCents }).from(variants).where(inArray(variants.id, ids)),
    conn
      .select({ variantId: priceHistory.variantId, priceCents: priceHistory.priceCents, validFrom: priceHistory.validFrom })
      .from(priceHistory)
      .where(and(inArray(priceHistory.variantId, ids), lte(priceHistory.validFrom, now)))
      .orderBy(asc(priceHistory.validFrom), asc(priceHistory.id)),
  ]);
  const byVariant = new Map<string, PriceHistoryPoint[]>();
  for (const h of history) {
    const list = byVariant.get(h.variantId) ?? [];
    list.push({ priceCents: h.priceCents, validFrom: h.validFrom });
    byVariant.set(h.variantId, list);
  }
  for (const v of current) {
    const lowest = computeLowestPriorPrice(byVariant.get(v.id) ?? [], v.priceCents, now);
    if (lowest !== null) result.set(v.id, lowest);
  }
  return result;
}

/**
 * Vorpreis, der als Streichpreis angezeigt werden darf; null = keiner.
 * `lowest30DaysCents` ist der belegte niedrigste Preis der letzten 30 Tage (null/undefined = unbekannt).
 * Angezeigt wird der belegte Tiefstpreis, nur wenn der Streichpreis genau diesem entspricht und ueber dem Preis liegt.
 */
export function displayableCompareAtCents(variant: { priceCents: number; compareAtCents: number | null }, lowest30DaysCents?: number | null): number | null {
  const { priceCents, compareAtCents } = variant;
  if (lowest30DaysCents === null || lowest30DaysCents === undefined) return null;
  if (compareAtCents === null || compareAtCents !== lowest30DaysCents) return null;
  return lowest30DaysCents > priceCents ? lowest30DaysCents : null;
}

/** Varianten (aus `candidates`), deren Streichpreis nach Omnibus angezeigt werden darf. */
export async function omnibusReducedVariantIds(
  candidates: readonly { id: string; priceCents: number; compareAtCents: number | null }[],
  now: Date = new Date(),
  db?: DbOrTx,
): Promise<Set<string>> {
  const relevant = candidates.filter((c) => c.compareAtCents !== null && c.compareAtCents > c.priceCents);
  const lowest = await lowestPriceLast30Days(
    relevant.map((c) => c.id),
    now,
    db,
  );
  return new Set(relevant.filter((c) => displayableCompareAtCents(c, lowest.get(c.id)) !== null).map((c) => c.id));
}

/** Vorauswahl in SQL: aktive Varianten mit gesetztem Streichpreis ueber dem Preis. */
export function reducedCandidateCondition() {
  return and(eq(variants.active, true), sql`${variants.compareAtCents} > ${variants.priceCents}`);
}
