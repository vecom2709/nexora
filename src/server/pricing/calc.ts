/**
 * Reine Rechenlogik der Profit Engine (ohne Datenbank, voll testbar).
 *
 * Grundsaetze:
 * - Geld in Integer-Cent, Anteile in Basispunkten, Rundung kaufmaennisch (src/lib/money.ts).
 * - Unbekannte Werte sind null und stehen zusaetzlich in `unknown`; es wird nie 0 angenommen.
 * - Pflichtanteile (Nettoerloes, Einkauf, Lieferantenversand, Lieferantengebuehr, Zahlungsgebuehr): fehlt einer,
 *   sind Gesamtkosten, Deckungsbeitrag und Marge unbekannt (null).
 * - Risikoanteile (Retouren, Werbung, Sonstiges, Rabatte): fehlt einer, wird er ausgewiesen (`unknown`) und
 *   `partial` gesetzt; die Gesamtkosten sind dann eine Untergrenze. Ein negativer Deckungsbeitrag bleibt damit
 *   sicher negativ, ein positiver ist nur unter Vorbehalt positiv (der Publisher behandelt das als Warnung).
 */
import { netFromGross, percentOf, roundHalfUp, vatOnNet } from "@/lib/money";
import type { TaxRegime } from "@/server/contracts";

export const MAX_PRICE_CENTS = 100_000_000;

export type PriceRounding = "none" | "x90" | "x99" | "x00";

export type CostInputs = {
  /** Verkaufspreis in der Preisbedeutung laut Einstellungen. */
  priceCents: number;
  regime: TaxRegime;
  pricesIncludeVat: boolean;
  /** IVA-Satz des Sitzlandes fuer die Steuerklasse; null = nicht hinterlegt. */
  vatRateBp: number | null;
  /** Einkaufspreis netto in EUR; null = unbekannt (fehlt oder Wechselkurs fehlt). */
  purchaseCents: number | null;
  supplierShippingCents: number | null;
  supplierFeeCents: number | null;
  paymentFeeBp: number | null;
  paymentFeeFixedCents: number | null;
  returnRateBp: number | null;
  adCostBp: number | null;
  otherCostBp: number | null;
  /** Erwarteter Rabattanteil vom Nettoerloes (Rabattcodes, Aktionen). */
  discountBp: number | null;
};

export type CostResult = {
  priceCents: number;
  /** Bruttobetrag, den der Kunde zahlt (Grundlage der Zahlungsgebuehr). */
  grossCents: number | null;
  netRevenueCents: number | null;
  vatCents: number | null;
  purchaseCents: number | null;
  supplierShippingCents: number | null;
  supplierFeeCents: number | null;
  paymentFeeCents: number | null;
  returnCostCents: number | null;
  adCostCents: number | null;
  otherCostCents: number | null;
  discountCents: number | null;
  totalCostCents: number | null;
  profitCents: number | null;
  marginBp: number | null;
  unknown: string[];
  /** true, wenn Risikoanteile unbekannt sind (Gesamtkosten = Untergrenze). */
  partial: boolean;
};

/** Pflichtanteile: ohne sie gibt es keinen Deckungsbeitrag. */
export const MANDATORY_COST_KEYS = ["netRevenueCents", "purchaseCents", "supplierShippingCents", "supplierFeeCents", "paymentFeeCents"] as const;
/** Risikoanteile: fehlen sie, ist das Ergebnis eine Untergrenze der Kosten. */
export const RISK_COST_KEYS = ["returnCostCents", "adCostCents", "otherCostCents", "discountCents"] as const;

function share(base: number | null, bp: number | null): number | null {
  if (base === null || bp === null) return null;
  return percentOf(base, bp);
}

/** Vollkosten und Deckungsbeitrag je Stueck bei einem Verkaufspreis. */
export function computeCostAt(input: CostInputs): CostResult {
  const price = input.priceCents;
  let netRevenueCents: number | null;
  let vatCents: number | null;
  let grossCents: number | null;

  if (input.regime === "forfettario") {
    // Regime forfettario: keine IVA im Preis; der Preis ist der Erloes.
    netRevenueCents = price;
    vatCents = 0;
    grossCents = price;
  } else if (input.vatRateBp === null) {
    netRevenueCents = null;
    vatCents = null;
    grossCents = input.pricesIncludeVat ? price : null;
  } else if (input.pricesIncludeVat) {
    netRevenueCents = netFromGross(price, input.vatRateBp);
    vatCents = price - netRevenueCents;
    grossCents = price;
  } else {
    netRevenueCents = price;
    vatCents = vatOnNet(price, input.vatRateBp);
    grossCents = price + vatCents;
  }

  const paymentFeeCents =
    input.paymentFeeBp === null || input.paymentFeeFixedCents === null || grossCents === null
      ? null
      : percentOf(grossCents, input.paymentFeeBp) + input.paymentFeeFixedCents;

  const result: CostResult = {
    priceCents: price,
    grossCents,
    netRevenueCents,
    vatCents,
    purchaseCents: input.purchaseCents,
    supplierShippingCents: input.supplierShippingCents,
    supplierFeeCents: input.supplierFeeCents,
    paymentFeeCents,
    returnCostCents: share(price, input.returnRateBp),
    adCostCents: share(price, input.adCostBp),
    otherCostCents: share(price, input.otherCostBp),
    discountCents: share(netRevenueCents, input.discountBp),
    totalCostCents: null,
    profitCents: null,
    marginBp: null,
    unknown: [],
    partial: false,
  };

  const unknown: string[] = [];
  if (vatCents === null) unknown.push("vatCents");
  for (const key of MANDATORY_COST_KEYS) if (result[key] === null) unknown.push(key);
  const riskUnknown = RISK_COST_KEYS.filter((key) => result[key] === null);
  unknown.push(...riskUnknown);
  result.unknown = unknown;
  result.partial = riskUnknown.length > 0;

  const mandatoryKnown = MANDATORY_COST_KEYS.every((key) => result[key] !== null);
  if (mandatoryKnown && netRevenueCents !== null) {
    const costParts = [
      result.purchaseCents,
      result.supplierShippingCents,
      result.supplierFeeCents,
      result.paymentFeeCents,
      result.returnCostCents,
      result.adCostCents,
      result.otherCostCents,
      result.discountCents,
    ];
    const total = costParts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
    result.totalCostCents = total;
    result.profitCents = netRevenueCents - total;
    result.marginBp = netRevenueCents > 0 ? roundHalfUp((result.profitCents * 10000) / netRevenueCents) : null;
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Rundung                                                             */
/* ------------------------------------------------------------------ */

const ENDINGS: Record<Exclude<PriceRounding, "none">, number> = { x90: 90, x99: 99, x00: 0 };

/** Kleinster Preis >= cents mit der gewuenschten Endung (x,90 / x,99 / volle Euro). */
export function roundPriceUp(cents: number, rounding: PriceRounding): number {
  if (rounding === "none") return cents;
  const ending = ENDINGS[rounding];
  const candidate = Math.floor(cents / 100) * 100 + ending;
  return candidate >= cents ? candidate : candidate + 100;
}

/** Groesster Preis <= cents mit der gewuenschten Endung; nie unter 0. */
export function roundPriceDown(cents: number, rounding: PriceRounding): number {
  if (rounding === "none") return cents;
  const ending = ENDINGS[rounding];
  const candidate = Math.floor(cents / 100) * 100 + ending;
  const down = candidate <= cents ? candidate : candidate - 100;
  return Math.max(0, down);
}

/* ------------------------------------------------------------------ */
/* Preisempfehlung                                                     */
/* ------------------------------------------------------------------ */

export type RecommendationTargets = {
  minProfitCents: number | null;
  minMarginBp: number | null;
  targetMarginBp: number | null;
  maxPriceCents: number | null;
  rounding: PriceRounding;
};

export type RecommendationResult = {
  recommendedPriceCents: number | null;
  /** Kleinster Preis, der Mindestgewinn, Mindestmarge und Kostendeckung erfuellt. */
  minPriceCents: number | null;
  maxPriceCents: number | null;
  reasons: string[];
  unknown: string[];
};

/** Kleinster Preis in [1, MAX] mit erfuelltem Praedikat (Praedikat ist bis auf Cent-Rundung monoton). */
function smallestPrice(predicate: (price: number) => boolean): number | null {
  if (!predicate(MAX_PRICE_CENTS)) return null;
  let lo = 1;
  let hi = MAX_PRICE_CENTS;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (predicate(mid)) hi = mid;
    else lo = mid + 1;
  }
  // Rundungsspruenge einzelner Cent ausgleichen: bis zum naechsten tatsaechlich erfuellten Preis gehen.
  let price = lo;
  for (let i = 0; i < 100 && !predicate(price); i++) price++;
  return predicate(price) ? price : null;
}

/**
 * Empfohlener Verkaufspreis: Zielmarge (sonst Mindestgewinn/-marge), aufgerundet laut Rundungsregel,
 * begrenzt durch den Maximalpreis. costAt berechnet die Vollkosten fuer einen beliebigen Preis.
 */
export function recommendPriceFor(costAt: (priceCents: number) => CostResult, targets: RecommendationTargets): RecommendationResult {
  const probe = costAt(10_000);
  const reasons: string[] = [];
  if (probe.totalCostCents === null) {
    return { recommendedPriceCents: null, minPriceCents: null, maxPriceCents: targets.maxPriceCents, reasons: ["cost_unknown"], unknown: probe.unknown };
  }
  const unknown = probe.unknown.filter((key) => key !== "vatCents");
  if (probe.partial) reasons.push("partial_costs");

  const meetsMin = (price: number): boolean => {
    const r = costAt(price);
    if (r.profitCents === null || r.profitCents < 0) return false;
    if (targets.minProfitCents !== null && r.profitCents < targets.minProfitCents) return false;
    if (targets.minMarginBp !== null && (r.marginBp === null || r.marginBp < targets.minMarginBp)) return false;
    return true;
  };
  const minPriceCents = smallestPrice(meetsMin);
  if (minPriceCents === null) {
    return { recommendedPriceCents: null, minPriceCents: null, maxPriceCents: targets.maxPriceCents, reasons: [...reasons, "unreachable"], unknown };
  }

  let recommended: number | null = null;
  if (targets.targetMarginBp !== null) {
    const target = targets.targetMarginBp;
    recommended = smallestPrice((price) => {
      if (!meetsMin(price)) return false;
      const r = costAt(price);
      return r.marginBp !== null && r.marginBp >= target;
    });
    if (recommended === null) return { recommendedPriceCents: null, minPriceCents, maxPriceCents: targets.maxPriceCents, reasons: [...reasons, "unreachable"], unknown };
    reasons.push("target_margin");
  } else if (targets.minProfitCents !== null || targets.minMarginBp !== null) {
    recommended = minPriceCents;
    if (targets.minProfitCents !== null) reasons.push("min_profit");
    if (targets.minMarginBp !== null) reasons.push("min_margin");
  } else {
    // Ohne Zielmarge und Mindestwerte gibt es keine Empfehlung, nur die Kostendeckung.
    reasons.push("break_even", "no_targets");
    return { recommendedPriceCents: null, minPriceCents, maxPriceCents: targets.maxPriceCents, reasons, unknown };
  }

  if (targets.rounding !== "none") {
    const rounded = roundPriceUp(recommended, targets.rounding);
    if (rounded !== recommended) reasons.push(`rounding_${targets.rounding}`);
    recommended = rounded;
  }

  const max = targets.maxPriceCents;
  if (max !== null && recommended > max) {
    if (minPriceCents > max) {
      return { recommendedPriceCents: null, minPriceCents, maxPriceCents: max, reasons: [...reasons, "max_price_cap", "unreachable_below_max"], unknown };
    }
    const down = roundPriceDown(max, targets.rounding);
    recommended = down >= minPriceCents ? down : max;
    reasons.push("max_price_cap");
  }
  return { recommendedPriceCents: recommended, minPriceCents, maxPriceCents: max, reasons, unknown };
}

/* ------------------------------------------------------------------ */
/* Bewertung                                                           */
/* ------------------------------------------------------------------ */

export type EvaluationStatus = "ok" | "below_min_profit" | "below_min_margin" | "negative_margin" | "above_max_price" | "unknown";

export function evaluationStatus(
  cost: Pick<CostResult, "totalCostCents" | "profitCents" | "marginBp" | "priceCents">,
  targets: Pick<RecommendationTargets, "minProfitCents" | "minMarginBp" | "maxPriceCents">,
): EvaluationStatus {
  if (cost.totalCostCents === null || cost.profitCents === null) return "unknown";
  if (cost.profitCents < 0) return "negative_margin";
  if (targets.minProfitCents !== null && cost.profitCents < targets.minProfitCents) return "below_min_profit";
  if (targets.minMarginBp !== null && (cost.marginBp === null || cost.marginBp < targets.minMarginBp)) return "below_min_margin";
  if (targets.maxPriceCents !== null && cost.priceCents > targets.maxPriceCents) return "above_max_price";
  return "ok";
}

/** Fremdwaehrung -> EUR-Cent mit manuell gepflegtem Kurs (EUR je Einheit, in Millionsteln). */
export function convertToEurCents(amountMinor: number, rateMicros: number): number {
  return roundHalfUp((amountMinor * rateMicros) / 1_000_000);
}
