import { describe, expect, it } from "vitest";
import { computeCostAt, convertToEurCents, evaluationStatus, recommendPriceFor, roundPriceDown, roundPriceUp, type CostInputs } from "./calc";

const base: Omit<CostInputs, "priceCents"> = {
  regime: "forfettario",
  pricesIncludeVat: true,
  vatRateBp: null,
  purchaseCents: 1000,
  supplierShippingCents: 300,
  supplierFeeCents: 50,
  paymentFeeBp: 150,
  paymentFeeFixedCents: 25,
  returnRateBp: 300,
  adCostBp: 1000,
  otherCostBp: 0,
  discountBp: 0,
};

describe("Vollkostenrechnung", () => {
  it("forfettario: Preis = Erloes, keine IVA, alle Anteile in Cent", () => {
    const r = computeCostAt({ ...base, priceCents: 2990 });
    expect(r.netRevenueCents).toBe(2990);
    expect(r.vatCents).toBe(0);
    expect(r.paymentFeeCents).toBe(45 + 25); // 1,5 % von 29,90 = 44,85 -> 45
    expect(r.returnCostCents).toBe(90); // 3 % von 29,90 = 89,7 -> 90
    expect(r.adCostCents).toBe(299);
    expect(r.otherCostCents).toBe(0);
    expect(r.discountCents).toBe(0);
    expect(r.totalCostCents).toBe(1000 + 300 + 50 + 70 + 90 + 299);
    expect(r.profitCents).toBe(2990 - 1809);
    expect(r.marginBp).toBe(Math.round((1181 * 10000) / 2990));
    expect(r.unknown).toEqual([]);
    expect(r.partial).toBe(false);
  });

  it("ordinario mit Bruttopreisen: IT-IVA wird herausgerechnet, Zahlungsgebuehr auf den Bruttobetrag", () => {
    const r = computeCostAt({ ...base, regime: "ordinario", vatRateBp: 2200, priceCents: 12200 });
    expect(r.netRevenueCents).toBe(10000);
    expect(r.vatCents).toBe(2200);
    expect(r.grossCents).toBe(12200);
    expect(r.paymentFeeCents).toBe(183 + 25);
  });

  it("ordinario mit Nettopreisen: IVA kommt hinzu, der Erloes ist der Preis", () => {
    const r = computeCostAt({ ...base, regime: "ordinario", pricesIncludeVat: false, vatRateBp: 2200, priceCents: 10000 });
    expect(r.netRevenueCents).toBe(10000);
    expect(r.vatCents).toBe(2200);
    expect(r.grossCents).toBe(12200);
  });

  it("ordinario ohne hinterlegten Steuersatz: Erloes und Deckungsbeitrag unbekannt statt geschaetzt", () => {
    const r = computeCostAt({ ...base, regime: "ordinario", vatRateBp: null, priceCents: 12200 });
    expect(r.netRevenueCents).toBeNull();
    expect(r.totalCostCents).toBeNull();
    expect(r.profitCents).toBeNull();
    expect(r.unknown).toEqual(expect.arrayContaining(["vatCents", "netRevenueCents"]));
  });

  it("fehlender Pflichtanteil (Lieferantenversand, Zahlungsgebuehr) macht den Deckungsbeitrag unbekannt", () => {
    const r = computeCostAt({ ...base, supplierShippingCents: null, paymentFeeFixedCents: null, priceCents: 2990 });
    expect(r.totalCostCents).toBeNull();
    expect(r.marginBp).toBeNull();
    expect(r.unknown).toEqual(expect.arrayContaining(["supplierShippingCents", "paymentFeeCents"]));
  });

  it("fehlende Risikoanteile werden ausgewiesen, nicht als 0 erfunden; Ergebnis ist eine Untergrenze", () => {
    const r = computeCostAt({ ...base, returnRateBp: null, adCostBp: null, discountBp: null, priceCents: 2990 });
    expect(r.returnCostCents).toBeNull();
    expect(r.adCostCents).toBeNull();
    expect(r.partial).toBe(true);
    expect(r.unknown).toEqual(["returnCostCents", "adCostCents", "discountCents"]);
    expect(r.totalCostCents).toBe(1000 + 300 + 50 + 70);
  });

  it("Rabatte mindern den Erloes anteilig", () => {
    const r = computeCostAt({ ...base, discountBp: 1000, priceCents: 5000 });
    expect(r.discountCents).toBe(500);
  });
});

describe("Rundung", () => {
  it("rundet auf x,90 / x,99 / volle Euro auf und wieder ab", () => {
    expect(roundPriceUp(1234, "x90")).toBe(1290);
    expect(roundPriceUp(1295, "x90")).toBe(1390);
    expect(roundPriceUp(1290, "x90")).toBe(1290);
    expect(roundPriceUp(1234, "x99")).toBe(1299);
    expect(roundPriceUp(1201, "x00")).toBe(1300);
    expect(roundPriceUp(1200, "x00")).toBe(1200);
    expect(roundPriceUp(1234, "none")).toBe(1234);
    expect(roundPriceDown(1250, "x90")).toBe(1190);
    expect(roundPriceDown(1299, "x99")).toBe(1299);
    expect(roundPriceDown(1299, "x00")).toBe(1200);
    expect(roundPriceDown(50, "x90")).toBe(0);
  });
});

describe("Preisempfehlung", () => {
  const costAt = (price: number) => computeCostAt({ ...base, priceCents: price });

  it("Zielmarge mit Rundungsregel: Empfehlung erfuellt Marge und endet auf ,90", () => {
    const rec = recommendPriceFor(costAt, { minProfitCents: null, minMarginBp: null, targetMarginBp: 3000, maxPriceCents: null, rounding: "x90" });
    expect(rec.recommendedPriceCents).not.toBeNull();
    expect(rec.recommendedPriceCents! % 100).toBe(90);
    expect(costAt(rec.recommendedPriceCents!).marginBp!).toBeGreaterThanOrEqual(3000);
    expect(costAt(rec.recommendedPriceCents! - 100).marginBp!).toBeLessThan(3000);
    expect(rec.reasons).toEqual(["target_margin", "rounding_x90"]);
    // Mindestpreis = Kostendeckung
    expect(costAt(rec.minPriceCents!).profitCents!).toBeGreaterThanOrEqual(0);
    expect(costAt(rec.minPriceCents! - 1).profitCents!).toBeLessThan(0);
  });

  it("Mindestgewinn ohne Zielmarge: kleinster Preis mit Mindestgewinn", () => {
    const rec = recommendPriceFor(costAt, { minProfitCents: 500, minMarginBp: null, targetMarginBp: null, maxPriceCents: null, rounding: "none" });
    expect(costAt(rec.recommendedPriceCents!).profitCents!).toBeGreaterThanOrEqual(500);
    expect(costAt(rec.recommendedPriceCents! - 1).profitCents!).toBeLessThan(500);
    expect(rec.reasons).toEqual(["min_profit"]);
  });

  it("Maximalpreis begrenzt die Empfehlung; liegt schon der Mindestpreis darueber, gibt es keine Empfehlung", () => {
    const capped = recommendPriceFor(costAt, { minProfitCents: null, minMarginBp: null, targetMarginBp: 5000, maxPriceCents: 3500, rounding: "x90" });
    expect(capped.recommendedPriceCents).toBe(3490);
    expect(capped.reasons).toContain("max_price_cap");
    const impossible = recommendPriceFor(costAt, { minProfitCents: 5000, minMarginBp: null, targetMarginBp: null, maxPriceCents: 3000, rounding: "none" });
    expect(impossible.recommendedPriceCents).toBeNull();
    expect(impossible.reasons).toContain("unreachable_below_max");
  });

  it("ohne Ziele keine Empfehlung, aber Kostendeckungspreis; ohne Kostendaten gar nichts", () => {
    const none = recommendPriceFor(costAt, { minProfitCents: null, minMarginBp: null, targetMarginBp: null, maxPriceCents: null, rounding: "none" });
    expect(none.recommendedPriceCents).toBeNull();
    expect(none.minPriceCents).not.toBeNull();
    expect(none.reasons).toEqual(["break_even", "no_targets"]);
    const unknownCost = recommendPriceFor((p) => computeCostAt({ ...base, purchaseCents: null, priceCents: p }), {
      minProfitCents: 100,
      minMarginBp: null,
      targetMarginBp: 3000,
      maxPriceCents: null,
      rounding: "none",
    });
    expect(unknownCost.recommendedPriceCents).toBeNull();
    expect(unknownCost.reasons).toEqual(["cost_unknown"]);
    expect(unknownCost.unknown).toContain("purchaseCents");
  });

  it("Kostenanteile ueber 100 %: unerreichbar statt Endlosschleife", () => {
    const rec = recommendPriceFor((p) => computeCostAt({ ...base, adCostBp: 9900, priceCents: p }), {
      minProfitCents: 100,
      minMarginBp: null,
      targetMarginBp: null,
      maxPriceCents: null,
      rounding: "none",
    });
    expect(rec.recommendedPriceCents).toBeNull();
    expect(rec.reasons).toContain("unreachable");
  });
});

describe("Bewertung und Waehrung", () => {
  it("ordnet Status nach Schwere", () => {
    const t = { minProfitCents: 300, minMarginBp: 2000, maxPriceCents: 5000 };
    expect(evaluationStatus({ totalCostCents: null, profitCents: null, marginBp: null, priceCents: 1000 }, t)).toBe("unknown");
    expect(evaluationStatus({ totalCostCents: 1100, profitCents: -100, marginBp: -1000, priceCents: 1000 }, t)).toBe("negative_margin");
    expect(evaluationStatus({ totalCostCents: 800, profitCents: 200, marginBp: 2000, priceCents: 1000 }, t)).toBe("below_min_profit");
    expect(evaluationStatus({ totalCostCents: 1700, profitCents: 300, marginBp: 1500, priceCents: 2000 }, t)).toBe("below_min_margin");
    expect(evaluationStatus({ totalCostCents: 1000, profitCents: 5000, marginBp: 8000, priceCents: 6000 }, t)).toBe("above_max_price");
    expect(evaluationStatus({ totalCostCents: 1000, profitCents: 1000, marginBp: 5000, priceCents: 2000 }, t)).toBe("ok");
  });

  it("rechnet Fremdwaehrung mit gepflegtem Kurs in EUR-Cent um", () => {
    expect(convertToEurCents(1000, 920_000)).toBe(920);
    expect(convertToEurCents(1999, 1_085_000)).toBe(2169);
  });
});
