import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EU_COUNTRIES } from "@/lib/countries";
import { metaDescriptionKey } from "./layout-meta";

const LOCALES = ["it", "de", "en", "fr", "es"] as const;
const common = (locale: string) =>
  JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, "common.json"), "utf8")) as { meta: Record<string, string> };

describe("Seitenbeschreibung und Lieferlaender", () => {
  it("verspricht EU-weite Lieferung nur, wenn alle EU-Laender beliefert werden", () => {
    expect(metaDescriptionKey(["IT", "DE", "AT"])).toBe("meta.description");
    expect(metaDescriptionKey([])).toBe("meta.description");
    expect(metaDescriptionKey(EU_COUNTRIES.map((c) => c.toLowerCase()))).toBe("meta.descriptionEu");
    expect(metaDescriptionKey([...EU_COUNTRIES, "CH"])).toBe("meta.descriptionEu");
    expect(metaDescriptionKey(EU_COUNTRIES.slice(1))).toBe("meta.description");
  });

  it("die Beschreibung ohne Lieferaussage nennt in keiner Sprache die EU", () => {
    for (const locale of LOCALES) {
      const meta = common(locale).meta;
      expect(meta.description, locale).toBeTruthy();
      expect(meta.descriptionEu, locale).toBeTruthy();
      expect(meta.description, locale).not.toMatch(/\b(EU|UE)\b/);
      expect(meta.descriptionEu, locale).toMatch(/\b(EU|UE)\b/);
    }
  });

  it("das Shop-Layout waehlt den Schluessel nach den Lieferlaendern", () => {
    const layout = readFileSync(path.join(process.cwd(), "src/app/[locale]/layout.tsx"), "utf8");
    expect(layout).toContain("t(metaDescriptionKey(settings.shop.shipToCountries))");
    expect(layout).not.toContain('t("meta.description")');
  });
});
