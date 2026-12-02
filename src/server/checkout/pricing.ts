import { percentOf } from "@/lib/money";

/** Obergrenze je Warenkorbposition. */
export const MAX_CART_QUANTITY = 99;

/** Rabattbetrag in Cent; nie hoeher als die Zwischensumme. percent: Basispunkte, fixed: Cent. */
export function computeDiscountCents(type: "percent" | "fixed", value: number, subtotalCents: number): number {
  if (subtotalCents <= 0 || value <= 0) return 0;
  const raw = type === "percent" ? percentOf(subtotalCents, Math.min(value, 10000)) : value;
  return Math.max(0, Math.min(raw, subtotalCents));
}

/**
 * Verteilt einen Rabatt proportional auf Positionen (abgerundet); die Restcent gehen an die
 * groesste Position. Keine Position erhaelt mehr Rabatt als ihren eigenen Betrag.
 */
export function allocateDiscount(lines: { key: string; amountCents: number }[], discountCents: number): Map<string, number> {
  const result = new Map<string, number>();
  const total = lines.reduce((sum, l) => sum + Math.max(0, l.amountCents), 0);
  const discount = Math.max(0, Math.min(Math.trunc(discountCents), total));
  for (const l of lines) result.set(l.key, 0);
  if (total <= 0 || discount === 0) return result;

  let allocated = 0;
  for (const l of lines) {
    const amount = Math.max(0, l.amountCents);
    // BigInt: exakte Ganzzahldivision ohne Fliesskommafehler.
    const share = Number((BigInt(discount) * BigInt(amount)) / BigInt(total));
    result.set(l.key, share);
    allocated += share;
  }

  let rest = discount - allocated;
  if (rest > 0) {
    // Groesste Position zuerst; bei Gleichstand die fruehere.
    const bySize = lines.map((l, index) => ({ l, index })).sort((a, b) => b.l.amountCents - a.l.amountCents || a.index - b.index);
    for (const { l } of bySize) {
      if (rest === 0) break;
      const current = result.get(l.key) ?? 0;
      const add = Math.min(rest, Math.max(0, l.amountCents) - current);
      if (add > 0) {
        result.set(l.key, current + add);
        rest -= add;
      }
    }
  }
  return result;
}
