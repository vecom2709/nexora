import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { MARKETING_MESSAGES, marketingTexts } from "./i18n";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else Object.assign(out, flatten(value, full));
  }
  return out;
}

describe("Shop-Texte marketing", () => {
  it("haben in allen fuenf Sprachen dieselben, nicht leeren Schluessel ohne Platzhalterreste", () => {
    const reference = Object.keys(flatten(MARKETING_MESSAGES.it as unknown as Tree)).sort();
    expect(reference.length).toBeGreaterThan(20);
    for (const locale of SUPPORTED_LOCALES) {
      const own = flatten(MARKETING_MESSAGES[locale] as unknown as Tree);
      expect(Object.keys(own).sort(), locale).toEqual(reference);
      for (const [key, text] of Object.entries(own)) {
        expect(text.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
        expect(text, `${locale}:${key}`).not.toMatch(/\bTODO\b|lorem ipsum|[{}]/i);
      }
    }
  });

  it("liefert Abschnitte je Sprache", () => {
    expect(marketingTexts("de", "unsubscribe").button).toBe("Abmelden");
    expect(marketingTexts("it", "newsletter").submit).toBe("Iscriviti");
  });
});
