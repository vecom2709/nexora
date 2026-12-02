import { describe, expect, it } from "vitest";
import { loadNamespaces } from "@/i18n/namespaces";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { showsReduction } from "./omnibus-price";

describe("OmnibusPrice", () => {
  it("zeigt eine Ermaessigung nur mit Vorpreis ueber dem aktuellen Preis", () => {
    expect(showsReduction(4000, 5000)).toBe(true);
    expect(showsReduction(4000, 4000)).toBe(false);
    expect(showsReduction(4000, null)).toBe(false);
  });

  it("hat den Hinweis 'Niedrigster Preis der letzten 30 Tage' in allen Shop-Sprachen", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const common = (await loadNamespaces(locale)).common as { price: Record<string, string> };
      expect(common.price.lowest30, locale).toMatch(/30/);
      expect(common.price.lowest30Value, locale).toContain("{price}");
      expect(common.price.lowest30Value?.startsWith(common.price.lowest30 ?? "-"), locale).toBe(true);
    }
    expect((await loadNamespaces("de")).common).toMatchObject({ price: { lowest30: "Niedrigster Preis der letzten 30 Tage" } });
  });
});
