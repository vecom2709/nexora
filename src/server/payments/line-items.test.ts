import { describe, expect, it } from "vitest";
import { DomainError } from "@/server/contracts";
import { buildCheckoutLines, computeExpiresAt, sumLines, type CheckoutOrderSource } from "./line-items";

function order(partial: Partial<CheckoutOrderSource> & Pick<CheckoutOrderSource, "items" | "totalCents">): CheckoutOrderSource {
  return { shippingNetCents: 0, taxCents: 0, shippingMethodName: null, locale: "de", ...partial };
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
  return "no_error";
}

describe("buildCheckoutLines", () => {
  it("uebergibt Stueckpreis x Menge und den Versand als eigene Position", () => {
    const lines = buildCheckoutLines(
      order({
        totalCents: 2 * 1999 + 1250 + 590,
        shippingNetCents: 484,
        taxCents: 900,
        shippingMethodName: "Standard",
        items: [
          { name: "T-Shirt", variantTitle: "Schwarz / M", quantity: 2, unitGrossCents: 1999, grossCents: 3998 },
          { name: "Tasse", variantTitle: "", quantity: 1, unitGrossCents: 1250, grossCents: 1250 },
        ],
      }),
    );
    expect(lines).toEqual([
      { name: "T-Shirt - Schwarz / M", unitAmountCents: 1999, quantity: 2 },
      { name: "Tasse", unitAmountCents: 1250, quantity: 1 },
      { name: "Versand: Standard", unitAmountCents: 590, quantity: 1 },
    ]);
    expect(sumLines(lines)).toBe(5838);
  });

  it("bildet rabattierte, glatt teilbare Positionen weiter mit Menge ab", () => {
    // 10 % Rabatt auf 2 x 20,00 EUR = 36,00 EUR
    const lines = buildCheckoutLines(
      order({ totalCents: 3600, items: [{ name: "Buch", variantTitle: "", quantity: 2, unitGrossCents: 2000, grossCents: 3600 }] }),
    );
    expect(lines).toEqual([{ name: "Buch", unitAmountCents: 1800, quantity: 2 }]);
  });

  it("bildet nicht teilbare Rabattbetraege als Menge 1 mit Namenszusatz ab", () => {
    // 3 x 9,99 EUR abzueglich 5,00 EUR = 24,97 EUR (nicht durch 3 teilbar)
    const lines = buildCheckoutLines(
      order({
        totalCents: 2497 + 499,
        shippingNetCents: 499,
        shippingMethodName: null,
        locale: "it",
        items: [{ name: "Calze", variantTitle: "42", quantity: 3, unitGrossCents: 999, grossCents: 2497 }],
      }),
    );
    expect(lines).toEqual([
      { name: "3 x Calze - 42", unitAmountCents: 2497, quantity: 1 },
      { name: "Spedizione", unitAmountCents: 499, quantity: 1 },
    ]);
    expect(sumLines(lines)).toBe(2996);
  });

  it("trifft die Bestellsumme in gemischten Rabatt- und Mengenfaellen exakt", () => {
    const cases: CheckoutOrderSource[] = [
      order({
        totalCents: 1333 + 2667 + 700,
        shippingNetCents: 574,
        taxCents: 1000,
        items: [
          { name: "A", variantTitle: "", quantity: 2, unitGrossCents: 1000, grossCents: 1333 },
          { name: "B", variantTitle: "x", quantity: 4, unitGrossCents: 1000, grossCents: 2667 },
        ],
      }),
      order({
        totalCents: 7 * 143 + 1,
        shippingNetCents: 0,
        items: [
          { name: "A", variantTitle: "", quantity: 7, unitGrossCents: 143, grossCents: 1001 },
          { name: "Gratis", variantTitle: "", quantity: 1, unitGrossCents: 500, grossCents: 0 },
          { name: "C", variantTitle: "", quantity: 1, unitGrossCents: 1, grossCents: 1 },
        ],
      }),
      order({
        totalCents: 5000 - 1250 + 1000,
        shippingNetCents: 1000,
        taxCents: 0,
        items: [{ name: "A", variantTitle: "", quantity: 5, unitGrossCents: 1000, grossCents: 3750 }],
      }),
    ];
    for (const c of cases) {
      const lines = buildCheckoutLines(c);
      expect(sumLines(lines)).toBe(c.totalCents);
      for (const line of lines) {
        expect(Number.isInteger(line.unitAmountCents)).toBe(true);
        expect(line.unitAmountCents).toBeGreaterThanOrEqual(0);
        expect(line.quantity).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("wirft total_mismatch, wenn die Positionen die Bestellsumme uebersteigen", () => {
    expect(
      codeOf(() => buildCheckoutLines(order({ totalCents: 1500, items: [{ name: "A", variantTitle: "", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] }))),
    ).toBe("total_mismatch");
  });

  it("wirft total_mismatch bei Restbetrag ohne berechneten Versand", () => {
    expect(
      codeOf(() => buildCheckoutLines(order({ totalCents: 2100, items: [{ name: "A", variantTitle: "", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] }))),
    ).toBe("total_mismatch");
  });

  it("wirft total_mismatch, wenn der Restbetrag nicht zum Versand passt (z. B. unrabattierte Positionen)", () => {
    // Positionen unrabattiert gespeichert: Rest waere kleiner als der Netto-Versand.
    expect(
      codeOf(() =>
        buildCheckoutLines(
          order({
            totalCents: 2000 - 500 + 600,
            shippingNetCents: 600,
            items: [{ name: "A", variantTitle: "", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }],
          }),
        ),
      ),
    ).toBe("total_mismatch");
    // Rest groesser als Netto-Versand plus gesamte Steuer.
    expect(
      codeOf(() =>
        buildCheckoutLines(
          order({
            totalCents: 2000 + 900,
            shippingNetCents: 500,
            taxCents: 100,
            items: [{ name: "A", variantTitle: "", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }],
          }),
        ),
      ),
    ).toBe("total_mismatch");
  });

  it("lehnt leere Bestellungen, ungueltige Mengen und Kleinstbetraege ab", () => {
    expect(codeOf(() => buildCheckoutLines(order({ totalCents: 1000, items: [] })))).toBe("total_mismatch");
    expect(
      codeOf(() => buildCheckoutLines(order({ totalCents: 1000, items: [{ name: "A", variantTitle: "", quantity: 0, unitGrossCents: 1000, grossCents: 1000 }] }))),
    ).toBe("total_mismatch");
    expect(
      codeOf(() => buildCheckoutLines(order({ totalCents: 49, items: [{ name: "A", variantTitle: "", quantity: 1, unitGrossCents: 49, grossCents: 49 }] }))),
    ).toBe("amount_too_small");
  });

  it("kuerzt ueberlange Namen auf das Stripe-Limit", () => {
    const lines = buildCheckoutLines(
      order({ totalCents: 1000, items: [{ name: "N".repeat(400), variantTitle: "", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] }),
    );
    expect(lines[0]?.name.length).toBe(250);
  });
});

describe("computeExpiresAt", () => {
  const now = new Date("2026-03-01T12:00:10Z");
  const nowSec = Math.floor(now.getTime() / 1000);

  it("verwendet Bestellzeit + Timeout, wenn das im Stripe-Fenster liegt", () => {
    const created = new Date("2026-03-01T11:50:00Z");
    expect(computeExpiresAt(created, 120, now)).toBe(Math.floor(created.getTime() / 1000) + 120 * 60);
  });

  it("haelt das Stripe-Minimum von 30 Minuten ein", () => {
    const expires = computeExpiresAt(new Date("2026-03-01T11:00:00Z"), 15, now);
    expect(expires - nowSec).toBeGreaterThanOrEqual(30 * 60);
    expect(expires - nowSec).toBeLessThanOrEqual(33 * 60);
    expect(expires % 60).toBe(0);
  });

  it("haelt das Stripe-Maximum von 24 Stunden ein", () => {
    const expires = computeExpiresAt(now, 7 * 24 * 60, now);
    expect(expires - nowSec).toBeLessThan(24 * 60 * 60);
    expect(expires - nowSec).toBeGreaterThan(23 * 60 * 60);
  });

  it("liefert innerhalb derselben Minute denselben Wert", () => {
    const created = new Date("2026-03-01T11:00:00Z");
    expect(computeExpiresAt(created, 15, new Date("2026-03-01T12:00:01Z"))).toBe(computeExpiresAt(created, 15, new Date("2026-03-01T12:00:59Z")));
  });
});
