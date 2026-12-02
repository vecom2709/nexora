import { describe, expect, it } from "vitest";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { shopSettingsSchema } from "@/server/settings";
import { LEGAL_DOC_IDS } from "./completeness";
import { buildLegalDocument, LEGAL_DOC_SEGMENTS, priceNoteKey } from "./documents";
import { buildLegalFacts, LEGAL_TEXT_DATE, publicShippingRates, splitParagraphs, type LegalShippingRateInput } from "./facts";
import { formatLegalDate, formatWeight, sortCountries, telHref, weightLabel } from "./format";

function rate(patch: Partial<LegalShippingRateInput>): LegalShippingRateInput {
  return {
    id: "r1",
    name: "Standard",
    countries: ["IT"],
    minWeightGrams: 0,
    maxWeightGrams: null,
    priceCents: 690,
    freeAboveCents: null,
    deliveryDaysMin: 2,
    deliveryDaysMax: 4,
    active: true,
    ...patch,
  };
}

/** Testwerte, keine echte Firma. */
const filled = shopSettingsSchema.parse({
  shop: { name: "Bottega Prova", supportEmail: "aiuto@bottega-prova.test", shipToCountries: ["it", "DE", "DE", "US"] },
  company: {
    legalName: " Bottega Prova di Test Persona ",
    vatNumber: "01234567890",
    address: { line1: "Via della Prova 1", postalCode: "20121", city: "Milano", province: "mi", country: "it" },
    email: "info@bottega-prova.test",
  },
  legal: { extraImprint: "Erster Absatz.\n\nZweiter Absatz\nmit Umbruch.\n\n   " },
});

describe("buildLegalFacts", () => {
  it("uebernimmt nur vorhandene Angaben und erfindet nichts", () => {
    const facts = buildLegalFacts(shopSettingsSchema.parse({}));
    expect(facts.company).toEqual({
      legalName: "",
      street: "",
      cityLine: "",
      country: "",
      vatNumber: "",
      codiceFiscale: "",
      reaNumber: "",
      pec: "",
      email: "",
      phone: "",
    });
    expect(facts.hasIdentity).toBe(false);
    expect(facts.hasPostalAddress).toBe(false);
    expect(facts.hasContact).toBe(false);
    expect(facts.extraImprint).toEqual([]);
    expect(facts.rates).toEqual([]);
    expect(facts.withdrawalDays).toBe(14);
  });

  it("bereitet Anschrift, Kontakt, Lieferlaender und Freitext auf", () => {
    const facts = buildLegalFacts(filled);
    expect(facts.company.legalName).toBe("Bottega Prova di Test Persona");
    expect(facts.company.cityLine).toBe("20121 Milano (MI)");
    expect(facts.company.country).toBe("IT");
    // Kundenkontakt: Service-Adresse vor der Unternehmensadresse.
    expect(facts.company.email).toBe("aiuto@bottega-prova.test");
    expect(facts.hasIdentity && facts.hasPostalAddress && facts.hasContact).toBe(true);
    // Grossschreibung, ohne Dubletten, nur EU-Staaten.
    expect(facts.shipToCountries).toEqual(["IT", "DE"]);
    expect(facts.extraImprint).toEqual(["Erster Absatz.", "Zweiter Absatz\nmit Umbruch."]);
    expect(splitParagraphs("  ")).toEqual([]);
  });

  it("zeigt nur aktive Tarife fuer Lieferlaender des Shops", () => {
    const rates = publicShippingRates(
      [
        rate({ id: "a", name: "Standard", countries: ["it", "DE"] }),
        rate({ id: "b", name: "Express", countries: ["IT", "US"], priceCents: 1290 }),
        rate({ id: "c", name: "Inaktiv", active: false }),
        rate({ id: "d", name: "Nur Schweiz", countries: ["CH"] }),
      ],
      ["IT", "DE"],
    );
    expect(rates.map((entry) => entry.id)).toEqual(["b", "a"]);
    expect(rates[0]).toMatchObject({ countries: ["IT"], allCountries: false });
    expect(rates[1]).toMatchObject({ countries: ["IT", "DE"], allCountries: true });
    expect(publicShippingRates([rate({})], [])).toEqual([]);
  });

  it("fuehrt ein gueltiges Stand-Datum", () => {
    expect(LEGAL_TEXT_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(new Date(`${LEGAL_TEXT_DATE}T00:00:00Z`).getTime())).toBe(false);
  });
});

describe("buildLegalDocument", () => {
  it("hat fuer jede Rechtsseite ein URL-Segment, das zu SHOP_ROUTES passt", () => {
    for (const id of LEGAL_DOC_IDS) expect(SHOP_ROUTES.legal[id]).toBe(`/legal/${LEGAL_DOC_SEGMENTS[id]}`);
  });

  it("vergibt je Dokument eindeutige, URL-taugliche Anker", () => {
    const facts = buildLegalFacts(filled);
    for (const id of LEGAL_DOC_IDS) {
      const ids = buildLegalDocument(id, facts).sections.map((section) => section.id);
      expect(ids.length, id).toBeGreaterThan(2);
      expect(new Set(ids).size, id).toBe(ids.length);
      for (const anchor of ids) expect(anchor, id).toMatch(/^[a-z][a-z-]*$/);
      // Von der Seite selbst vergebene IDs.
      for (const reserved of ["top", "main", "legal-toc-title", "legal-more-title"]) expect(ids, id).not.toContain(reserved);
    }
  });

  it("laesst im Impressum Abschnitte ohne Daten weg, statt Platzhalter zu zeigen", () => {
    const empty = buildLegalDocument("imprint", buildLegalFacts(shopSettingsSchema.parse({})));
    expect(empty.sections.map((section) => section.id)).toEqual(["provider", "disputes", "content"]);
    const full = buildLegalDocument("imprint", buildLegalFacts(filled));
    expect(full.sections.map((section) => section.id)).toEqual(["provider", "contact", "additional", "disputes", "content"]);
  });

  it("waehlt den Preishinweis nach Steuerregime und Preisart", () => {
    expect(priceNoteKey({ regime: "forfettario", pricesIncludeVat: true })).toBe("terms.prices.forfettarioGross");
    expect(priceNoteKey({ regime: "forfettario", pricesIncludeVat: false })).toBe("terms.prices.forfettarioNet");
    expect(priceNoteKey({ regime: "ordinario", pricesIncludeVat: true })).toBe("terms.prices.ordinarioGross");
    expect(priceNoteKey({ regime: "ordinario", pricesIncludeVat: false })).toBe("terms.prices.ordinarioNet");

    const keysOf = (tax: { regime: "forfettario" | "ordinario"; ossRegistered: boolean }) => {
      const facts = buildLegalFacts(shopSettingsSchema.parse({ tax }));
      const prices = buildLegalDocument("terms", facts).sections.find((section) => section.id === "prices");
      return (prices?.blocks ?? []).map((block) => (block.kind === "p" ? block.key : block.kind));
    };
    expect(keysOf({ regime: "forfettario", ossRegistered: false })).toEqual([
      "terms.prices.forfettarioGross",
      "terms.prices.ossThreshold",
      "terms.prices.shipping",
      "terms.prices.invoice",
    ]);
    expect(keysOf({ regime: "ordinario", ossRegistered: true })).toEqual([
      "terms.prices.ordinarioGross",
      "terms.prices.oss",
      "terms.prices.business",
      "terms.prices.shipping",
      "terms.prices.invoice",
    ]);
  });

  it("nennt in der Widerrufsbelehrung die Ruecksendekosten und nur dann die eigene Anschrift, wenn es eine gibt", () => {
    const blocks = (settings: Parameters<typeof buildLegalFacts>[0]) =>
      buildLegalDocument("withdrawal", buildLegalFacts(settings))
        .sections.find((section) => section.id === "consequences")
        ?.blocks.map((block) => (block.kind === "p" || block.kind === "note" ? block.key : block.kind));
    expect(blocks(filled)).toContain("withdrawal.consequences.returnWithAddress");
    expect(blocks(filled)).toContain("withdrawal.consequences.costsConsumer");
    expect(blocks(shopSettingsSchema.parse({}))).toContain("withdrawal.consequences.returnWithoutAddress");
  });
});

describe("Formatierung", () => {
  it("schreibt Gewichte in Gramm oder Kilogramm", () => {
    expect(formatWeight(500, "de")).toBe("500 g");
    expect(formatWeight(2500, "de")).toBe("2,5 kg");
    expect(formatWeight(1000, "en")).toBe("1 kg");
  });

  it("waehlt die Formulierung der Gewichtsspanne", () => {
    expect(weightLabel({ minWeightGrams: 0, maxWeightGrams: null })).toEqual({ key: "weightAny" });
    expect(weightLabel({ minWeightGrams: 0, maxWeightGrams: 2000 })).toEqual({ key: "weightUpTo", max: 2000 });
    expect(weightLabel({ minWeightGrams: 2001, maxWeightGrams: null })).toEqual({ key: "weightFrom", min: 2001 });
    expect(weightLabel({ minWeightGrams: 2001, maxWeightGrams: 5000 })).toEqual({ key: "weightRange", min: 2001, max: 5000 });
  });

  it("schreibt das Stand-Datum in der Sprache der Seite aus", () => {
    expect(formatLegalDate("2026-11-30", "de")).toBe("30. November 2026");
    expect(formatLegalDate("2026-11-30", "it")).toBe("30 novembre 2026");
    expect(formatLegalDate("2026-11-30", "es")).toBe("30 de noviembre de 2026");
  });

  it("sortiert Laender nach ihrem Namen in der Sprache und baut tel:-Links", () => {
    const names: Record<string, string> = { AT: "Österreich", DE: "Deutschland", IT: "Italien" };
    expect(sortCountries(["IT", "AT", "DE"], "de", (code) => names[code] ?? code).map((entry) => entry.code)).toEqual(["DE", "IT", "AT"]);
    expect(telHref("+39 02 000-0000")).toBe("tel:+39020000000");
  });
});
