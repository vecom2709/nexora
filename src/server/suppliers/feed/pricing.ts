import { percentOf, vatOnNet } from "@/lib/money";

/**
 * Rundet kaufmaennisch auf den naechstgelegenen Schwellenpreis mit Endung ,90 oder ,99.
 * Bei gleichem Abstand gewinnt der hoehere Preis. Kleinster Preis: 0,90.
 */
export function roundToCharmPrice(cents: number): number {
  if (!Number.isInteger(cents)) throw new Error("Preis muss ein ganzzahliger Cent-Betrag sein");
  if (cents <= 90) return 90;
  const euro = Math.floor(cents / 100);
  const candidates = [(euro - 1) * 100 + 99, euro * 100 + 90, euro * 100 + 99];
  let best = 90;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    if (c < 90) continue;
    const diff = Math.abs(c - cents);
    if (diff <= bestDiff) {
      best = c;
      bestDiff = diff;
    }
  }
  return best;
}

function nextCharmPriceAbove(cents: number): number {
  return cents % 100 === 90 ? cents + 9 : cents + 91;
}

/**
 * Verkaufspreis aus Einkaufspreis (netto): Einkaufspreis x (1 + Aufschlag), bei Bruttopreisen
 * zuzueglich Umsatzsteuer, danach Rundung auf ,90/,99. Das Ergebnis liegt nie unter dem
 * Einstandspreis (bei Bruttopreisen: Einkaufspreis zuzueglich Umsatzsteuer).
 */
export function computeSalePriceCents(input: {
  costCents: number;
  markupBp: number;
  pricesIncludeVat: boolean;
  /** Steuersatz in Basispunkten; nur bei pricesIncludeVat relevant. */
  vatRateBp: number;
}): number {
  const { costCents, markupBp, pricesIncludeVat, vatRateBp } = input;
  if (!Number.isInteger(costCents) || costCents <= 0) throw new Error("Einkaufspreis muss groesser als 0 sein");
  if (!Number.isInteger(markupBp) || markupBp < 0) throw new Error("Aufschlag muss >= 0 Basispunkte sein");
  if (!Number.isInteger(vatRateBp) || vatRateBp < 0) throw new Error("Steuersatz muss >= 0 Basispunkte sein");
  const net = costCents + percentOf(costCents, markupBp);
  const base = pricesIncludeVat ? net + vatOnNet(net, vatRateBp) : net;
  const floor = pricesIncludeVat ? costCents + vatOnNet(costCents, vatRateBp) : costCents;
  let price = roundToCharmPrice(base);
  while (price < floor) price = nextCharmPriceAbove(price);
  return price;
}
