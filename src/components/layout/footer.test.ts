import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { footerPriceNoteKey } from "./footer";

const VAT_WORDS = /MwSt|Mehrwertsteuer|Umsatzsteuer|\bIVA\b|\bVAT\b|\bTVA\b/i;

function footerMessages(locale: string): Record<string, string> {
  return JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, "footer.json"), "utf8")) as Record<string, string>;
}

describe("Preishinweis der Fusszeile", () => {
  it("nennt im regime ordinario die Umsatzsteuer, je nach Preisangabe enthalten oder zuzueglich", () => {
    expect(footerPriceNoteKey({ regime: "ordinario", pricesIncludeVat: true })).toBe("pricesInclVat");
    expect(footerPriceNoteKey({ regime: "ordinario", pricesIncludeVat: false })).toBe("pricesNet");
  });

  it("bleibt im regime forfettario neutral (kein Steuerausweis, kein 'zuzueglich Umsatzsteuer')", () => {
    expect(footerPriceNoteKey({ regime: "forfettario", pricesIncludeVat: true })).toBe("pricesFinal");
    expect(footerPriceNoteKey({ regime: "forfettario", pricesIncludeVat: false })).toBe("pricesAtCheckout");
  });

  it.each(SUPPORTED_LOCALES)("hat in %s alle vier Hinweise, die forfettario-Texte ohne Steuerart", (locale) => {
    const messages = footerMessages(locale);
    for (const key of ["pricesInclVat", "pricesNet", "pricesFinal", "pricesAtCheckout"]) {
      expect(typeof messages[key], key).toBe("string");
      expect(messages[key]?.trim().length, key).toBeGreaterThan(0);
    }
    expect(messages.pricesFinal, "pricesFinal").not.toMatch(VAT_WORDS);
    expect(messages.pricesAtCheckout, "pricesAtCheckout").not.toMatch(VAT_WORDS);
    expect(messages.pricesInclVat, "pricesInclVat").toMatch(VAT_WORDS);
    expect(messages.pricesNet, "pricesNet").toMatch(VAT_WORDS);
  });
});
