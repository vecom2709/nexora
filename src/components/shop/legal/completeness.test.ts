import { describe, expect, it } from "vitest";
import { shopSettingsSchema, type ShopSettings } from "@/server/settings";
import { getLegalCompleteness, LEGAL_DOC_IDS, type LegalSettings } from "./completeness";

/** Vollstaendige, formal gueltige Angaben (Testwerte, keine echte Firma). */
function completeSettings(): ShopSettings {
  return shopSettingsSchema.parse({
    shop: { name: "Bottega Prova", supportEmail: "aiuto@bottega-prova.test", shipToCountries: ["IT", "DE", "FR"] },
    company: {
      legalName: "Bottega Prova di Test Persona",
      vatNumber: "01234567890",
      codiceFiscale: "TSTPRS80A01H501U",
      address: { line1: "Via della Prova 1", postalCode: "20121", city: "Milano", province: "MI", country: "IT" },
      pec: "bottega-prova@pec.test",
      email: "info@bottega-prova.test",
      phone: "+39 02 0000000",
      reaNumber: "MI-0000000",
    },
    legal: { withdrawalDays: 14 },
  });
}

function fields(settings: LegalSettings): string[] {
  return getLegalCompleteness(settings).map((gap) => gap.field);
}

function reasons(settings: LegalSettings): [string, string][] {
  return getLegalCompleteness(settings).map((gap) => [gap.field, gap.reason]);
}

describe("getLegalCompleteness", () => {
  it("meldet nichts, wenn alle Pflichtangaben vorhanden und plausibel sind", () => {
    expect(getLegalCompleteness(completeSettings())).toEqual([]);
  });

  it("meldet bei leeren Standardeinstellungen jede Pflichtangabe genau einmal", () => {
    const gaps = getLegalCompleteness(shopSettingsSchema.parse({}));
    const found = gaps.map((gap) => gap.field);
    expect(found).toEqual([
      "company.legalName",
      "company.address.line1",
      "company.address.postalCode",
      "company.address.city",
      "company.address.province",
      "company.vatNumber",
      "company.codiceFiscale",
      "company.reaNumber",
      "company.pec",
      "company.email",
      "company.phone",
      // shop.name fehlt nicht mehr: Standardwert ist der Markenname "NEXORA" (nur der Platzhalter "Shop" gilt als fehlend).
    ]);
    expect(new Set(found).size).toBe(found.length);
    for (const gap of gaps) {
      expect(gap.reason).toBe("missing");
      expect(gap.label.trim().length, gap.field).toBeGreaterThan(0);
      expect(gap.hint.trim().length, gap.field).toBeGreaterThan(0);
      expect(gap.affects.length, gap.field).toBeGreaterThan(0);
      for (const doc of gap.affects) expect(LEGAL_DOC_IDS).toContain(doc);
    }
  });

  it("behandelt Leerzeichen wie eine fehlende Angabe", () => {
    const settings = completeSettings();
    settings.company.legalName = "   ";
    settings.company.phone = "\t";
    expect(fields(settings)).toEqual(["company.legalName", "company.phone"]);
  });

  it("nennt die betroffenen Rechtsseiten", () => {
    const settings = completeSettings();
    settings.company.legalName = "";
    settings.company.vatNumber = "";
    settings.company.phone = "";
    const byField = new Map(getLegalCompleteness(settings).map((gap) => [gap.field, gap]));
    expect(byField.get("company.legalName")?.affects).toEqual(["imprint", "terms", "withdrawal", "privacy"]);
    expect(byField.get("company.vatNumber")?.affects).toEqual(["imprint"]);
    expect(byField.get("company.phone")?.affects).toEqual(["imprint", "withdrawal"]);
  });

  it("prueft Partita IVA, Codice Fiscale und PEC formal", () => {
    const settings = completeSettings();
    settings.company.vatNumber = "IT01234567890";
    settings.company.codiceFiscale = "123";
    settings.company.pec = "keine-adresse";
    expect(reasons(settings)).toEqual([
      ["company.vatNumber", "invalid"],
      ["company.codiceFiscale", "invalid"],
      ["company.pec", "invalid"],
    ]);
  });

  it("akzeptiert den Codice Fiscale einer Gesellschaft (11 Ziffern) und einer Person (16 Zeichen)", () => {
    const settings = completeSettings();
    settings.company.codiceFiscale = "01234567890";
    expect(fields(settings)).toEqual([]);
    settings.company.codiceFiscale = "tstprs80a01h501u";
    expect(fields(settings)).toEqual([]);
  });

  it("verlangt das Provinzkuerzel nur bei italienischer Anschrift", () => {
    const settings = completeSettings();
    settings.company.address.province = "";
    expect(fields(settings)).toEqual(["company.address.province"]);
    settings.company.address.country = "AT";
    expect(fields(settings)).toEqual([]);
  });

  it("laesst eine der beiden E-Mail-Adressen genuegen, prueft aber jede vorhandene", () => {
    const settings = completeSettings();
    settings.company.email = "";
    expect(fields(settings)).toEqual([]);
    settings.shop.supportEmail = "";
    expect(reasons(settings)).toEqual([["company.email", "missing"]]);
    settings.company.email = "kaputt@";
    expect(reasons(settings)).toEqual([["company.email", "invalid"]]);
    settings.company.email = "info@bottega-prova.test";
    settings.shop.supportEmail = "ohne-at";
    expect(reasons(settings)).toEqual([["shop.supportEmail", "invalid"]]);
  });

  it("meldet den unveraenderten Standard-Shopnamen, fehlende Lieferlaender und eine zu kurze Widerrufsfrist", () => {
    const settings = completeSettings();
    settings.shop.name = "Shop";
    settings.shop.shipToCountries = [];
    // Das Schema verhindert Werte unter 14; die Pruefung greift trotzdem, falls ein Altwert in der Datenbank steht.
    settings.legal.withdrawalDays = 10;
    const gaps = getLegalCompleteness(settings);
    expect(gaps.map((gap) => [gap.field, gap.reason])).toEqual([
      ["shop.name", "missing"],
      ["shop.shipToCountries", "missing"],
      ["legal.withdrawalDays", "invalid"],
    ]);
    expect(gaps[1]?.affects).toEqual(["shippingPayment", "terms"]);
    settings.legal.withdrawalDays = 30;
    expect(fields(settings)).not.toContain("legal.withdrawalDays");
  });

  it("braucht die Bankverbindung nicht (sie gehoert nicht in die Rechtstexte)", () => {
    const settings = completeSettings();
    settings.company.iban = "";
    expect(fields(settings)).toEqual([]);
  });
});
