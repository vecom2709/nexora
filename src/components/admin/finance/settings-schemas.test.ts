import { describe, expect, it } from "vitest";
import { expenseFormSchema } from "./expense-input";
import { bpToInput, centsToInput, isValidIban, parseAmountToCents, parsePercentToBp } from "./inputs";
import { thresholdLevel } from "./threshold";
import {
  companySettingsFormSchema,
  legalSettingsFormSchema,
  passwordFormSchema,
  shopSettingsFormSchema,
  taxSettingsFormSchema,
  totpCodeSchema,
  vatRateFormSchema,
} from "./settings-schemas";

/** Feldpfade der Fehler eines safeParse-Ergebnisses. */
function paths(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }): string[] {
  return result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.path.map(String).join("."));
}

describe("Eingabehilfen", () => {
  it("rechnet Beträge ohne Fließkommafehler in Cent um", () => {
    expect(parseAmountToCents("0")).toBe(0);
    expect(parseAmountToCents("12")).toBe(1200);
    expect(parseAmountToCents("12,5")).toBe(1250);
    expect(parseAmountToCents("12.50")).toBe(1250);
    expect(parseAmountToCents("1.234,56")).toBe(123456);
    expect(parseAmountToCents("85000")).toBe(8_500_000);
    expect(parseAmountToCents("85.000")).toBe(8_500_000);
    expect(parseAmountToCents(" 19,99 € ")).toBe(1999);
    // 1,15 * 100 ergibt als Fließkommazahl 114,99999...
    expect(parseAmountToCents("1,15")).toBe(115);
    expect(parseAmountToCents("4,35")).toBe(435);
  });

  it("lehnt ungültige Beträge ab", () => {
    for (const value of ["", "-5", "abc", "1,234", "1.2.3", "12,", ",5", "1e3", "1 000,00x", "12345678901"]) {
      expect(parseAmountToCents(value), value).toBeNull();
    }
  });

  it("rechnet Prozentsätze in Basispunkte um", () => {
    expect(parsePercentToBp("22")).toBe(2200);
    expect(parsePercentToBp("24,48")).toBe(2448);
    expect(parsePercentToBp("5.5")).toBe(550);
    expect(parsePercentToBp("0")).toBe(0);
    expect(parsePercentToBp("40 %")).toBe(4000);
    expect(parsePercentToBp("")).toBeNull();
    expect(parsePercentToBp("-1")).toBeNull();
    expect(parsePercentToBp("5,555")).toBeNull();
  });

  it("stellt Werte für Eingabefelder so dar, dass sie wieder einlesbar sind", () => {
    for (const cents of [0, 5, 1250, 8_500_000, 123456]) expect(parseAmountToCents(centsToInput(cents))).toBe(cents);
    for (const bp of [0, 400, 550, 2200, 2448, 10_000]) expect(parsePercentToBp(bpToInput(bp))).toBe(bp);
    expect(centsToInput(1250)).toBe("12,50");
    expect(bpToInput(2200)).toBe("22");
    expect(bpToInput(550)).toBe("5,5");
    expect(bpToInput(2448)).toBe("24,48");
    expect(bpToInput(2205)).toBe("22,05");
  });

  it("prüft IBAN-Prüfziffern", () => {
    expect(isValidIban("IT60 X054 2811 1010 0000 0123 456")).toBe(true);
    expect(isValidIban("DE89370400440532013000")).toBe(true);
    expect(isValidIban("IT61X0542811101000000123456")).toBe(false);
    expect(isValidIban("IT60")).toBe(false);
    expect(isValidIban("")).toBe(false);
  });
});

describe("shopSettingsFormSchema", () => {
  const valid = {
    name: " Bottega ",
    defaultLocale: "it",
    locales: ["de", "it"],
    supportEmail: "hilfe@example.com",
    shipToCountries: ["de", "IT", "AT", "IT"],
    unpaidOrderTimeoutMinutes: "120",
  };

  it("normalisiert Sprachen und Lieferländer", () => {
    const parsed = shopSettingsFormSchema.parse(valid);
    expect(parsed.name).toBe("Bottega");
    expect(parsed.locales).toEqual(["it", "de"]);
    expect(parsed.shipToCountries).toEqual(["AT", "DE", "IT"]);
    expect(parsed.unpaidOrderTimeoutMinutes).toBe(120);
  });

  it("verlangt Name, mindestens eine Sprache und ein Lieferland", () => {
    const result = shopSettingsFormSchema.safeParse({ ...valid, name: " ", locales: [], shipToCountries: [] });
    expect(paths(result)).toEqual(expect.arrayContaining(["name", "locales", "shipToCountries"]));
  });

  it("verlangt, dass die Standardsprache aktiv ist", () => {
    expect(paths(shopSettingsFormSchema.safeParse({ ...valid, defaultLocale: "fr" }))).toContain("defaultLocale");
  });

  it("lehnt Länder außerhalb der EU, falsche E-Mail-Adressen und unzulässige Fristen ab", () => {
    expect(paths(shopSettingsFormSchema.safeParse({ ...valid, shipToCountries: ["IT", "CH"] }))).toContain("shipToCountries.1");
    expect(paths(shopSettingsFormSchema.safeParse({ ...valid, supportEmail: "kein-at" }))).toContain("supportEmail");
    expect(paths(shopSettingsFormSchema.safeParse({ ...valid, unpaidOrderTimeoutMinutes: "14" }))).toContain("unpaidOrderTimeoutMinutes");
    expect(paths(shopSettingsFormSchema.safeParse({ ...valid, unpaidOrderTimeoutMinutes: "1,5" }))).toContain("unpaidOrderTimeoutMinutes");
    expect(paths(shopSettingsFormSchema.safeParse({ ...valid, unpaidOrderTimeoutMinutes: "20161" }))).toContain("unpaidOrderTimeoutMinutes");
    expect(shopSettingsFormSchema.safeParse({ ...valid, supportEmail: "" }).success).toBe(true);
  });
});

describe("companySettingsFormSchema", () => {
  const empty = {
    legalName: "",
    vatNumber: "",
    codiceFiscale: "",
    line1: "",
    postalCode: "",
    city: "",
    province: "",
    country: "IT",
    pec: "",
    email: "",
    phone: "",
    reaNumber: "",
    iban: "",
  };

  it("lässt leere Stammdaten zu (Shop noch nicht eingerichtet)", () => {
    const parsed = companySettingsFormSchema.parse(empty);
    expect(parsed.address).toEqual({ line1: "", postalCode: "", city: "", province: "", country: "IT" });
    expect(parsed.vatNumber).toBe("");
  });

  it("prüft die Prüfziffer der Partita IVA und entfernt Präfix und Leerzeichen", () => {
    // 01234567897 ist eine rechnerisch gültige Partita IVA (Luhn-Variante), 01234567890 nicht.
    expect(companySettingsFormSchema.parse({ ...empty, vatNumber: "IT 0123 4567 897" }).vatNumber).toBe("01234567897");
    expect(paths(companySettingsFormSchema.safeParse({ ...empty, vatNumber: "01234567890" }))).toContain("vatNumber");
    expect(paths(companySettingsFormSchema.safeParse({ ...empty, vatNumber: "1234" }))).toContain("vatNumber");
  });

  it("prüft das Prüfzeichen des Codice Fiscale", () => {
    expect(companySettingsFormSchema.parse({ ...empty, codiceFiscale: "rssmra85t10a562s" }).codiceFiscale).toBe("RSSMRA85T10A562S");
    expect(paths(companySettingsFormSchema.safeParse({ ...empty, codiceFiscale: "RSSMRA85T10A562X" }))).toContain("codiceFiscale");
    // Gesellschaften: 11 Ziffern wie die Partita IVA.
    expect(companySettingsFormSchema.safeParse({ ...empty, codiceFiscale: "01234567897" }).success).toBe(true);
  });

  it("prüft CAP, Provinz, Land, IBAN, PEC und Telefon", () => {
    const result = companySettingsFormSchema.safeParse({
      ...empty,
      postalCode: "1234",
      province: "Bozen",
      country: "CH",
      iban: "IT61X0542811101000000123456",
      pec: "pec",
      phone: "abc",
    });
    expect(paths(result)).toEqual(expect.arrayContaining(["province", "country", "iban", "pec", "phone"]));
    expect(paths(companySettingsFormSchema.safeParse({ ...empty, postalCode: "1234" }))).toContain("postalCode");
    // Außerhalb Italiens gilt die fünfstellige CAP-Regel nicht.
    expect(companySettingsFormSchema.safeParse({ ...empty, country: "AT", postalCode: "6020" }).success).toBe(true);
  });

  it("normalisiert IBAN und Provinz", () => {
    const parsed = companySettingsFormSchema.parse({ ...empty, iban: "it60 x054 2811 1010 0000 0123 456", province: "bz", postalCode: "39100" });
    expect(parsed.iban).toBe("IT60X0542811101000000123456");
    expect(parsed.address.province).toBe("BZ");
  });
});

describe("taxSettingsFormSchema", () => {
  const valid = {
    regime: "forfettario",
    ossRegistered: false,
    pricesIncludeVat: true,
    forfettarioRevenueLimit: "85000",
    forfettarioCoefficient: "40",
    forfettarioSubstituteTax: "15",
    inpsRate: "24,48",
    invoiceSeries: "ft",
    creditNoteSeries: "NC",
    receiptSeries: "RC",
  };

  it("rechnet in Cent und Basispunkte um", () => {
    expect(taxSettingsFormSchema.parse(valid)).toEqual({
      regime: "forfettario",
      ossRegistered: false,
      pricesIncludeVat: true,
      forfettarioRevenueLimitCents: 8_500_000,
      forfettarioCoefficientBp: 4000,
      forfettarioSubstituteTaxBp: 1500,
      inpsRateBp: 2448,
      invoiceSeries: "FT",
      creditNoteSeries: "NC",
      receiptSeries: "RC",
    });
  });

  it("verlangt je Dokumentart einen eigenen Nummernkreis", () => {
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, creditNoteSeries: "FT" }))).toContain("creditNoteSeries");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, receiptSeries: "nc" }))).toContain("receiptSeries");
  });

  it("lehnt ungültige Kürzel, Regime und Prozentsätze ab", () => {
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, invoiceSeries: "FT 1" }))).toContain("invoiceSeries");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, invoiceSeries: "" }))).toContain("invoiceSeries");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, regime: "minimi" }))).toContain("regime");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, forfettarioCoefficient: "0" }))).toContain("forfettarioCoefficient");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, forfettarioCoefficient: "101" }))).toContain("forfettarioCoefficient");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, inpsRate: "viel" }))).toContain("inpsRate");
    expect(paths(taxSettingsFormSchema.safeParse({ ...valid, forfettarioRevenueLimit: "0" }))).toContain("forfettarioRevenueLimit");
  });
});

describe("vatRateFormSchema", () => {
  it("nimmt einen gültigen Satz an", () => {
    expect(vatRateFormSchema.parse({ country: "de", vatClass: "reduced", rate: "7", validFrom: "2026-01-01" })).toEqual({
      country: "DE",
      vatClass: "reduced",
      rateBp: 700,
      validFrom: "2026-01-01",
    });
  });

  it("lehnt Nicht-EU-Länder, unmögliche Daten und einen Nullsatz ungleich 0 ab", () => {
    expect(paths(vatRateFormSchema.safeParse({ country: "CH", vatClass: "standard", rate: "8,1", validFrom: "2026-01-01" }))).toContain("country");
    expect(paths(vatRateFormSchema.safeParse({ country: "IT", vatClass: "standard", rate: "22", validFrom: "2026-02-30" }))).toContain("validFrom");
    expect(paths(vatRateFormSchema.safeParse({ country: "IT", vatClass: "zero", rate: "4", validFrom: "2026-01-01" }))).toContain("rate");
    expect(paths(vatRateFormSchema.safeParse({ country: "IT", vatClass: "luxus", rate: "22", validFrom: "2026-01-01" }))).toContain("vatClass");
    expect(paths(vatRateFormSchema.safeParse({ country: "IT", vatClass: "standard", rate: "122", validFrom: "2026-01-01" }))).toContain("rate");
  });
});

describe("legalSettingsFormSchema", () => {
  it("erzwingt die Mindestfrist von 14 Tagen", () => {
    expect(legalSettingsFormSchema.parse({ withdrawalDays: "30", extraImprint: "  Text  " })).toEqual({ withdrawalDays: 30, extraImprint: "Text" });
    expect(paths(legalSettingsFormSchema.safeParse({ withdrawalDays: "13", extraImprint: "" }))).toContain("withdrawalDays");
    expect(paths(legalSettingsFormSchema.safeParse({ withdrawalDays: "vierzehn", extraImprint: "" }))).toContain("withdrawalDays");
    expect(paths(legalSettingsFormSchema.safeParse({ withdrawalDays: "14", extraImprint: "x".repeat(5001) }))).toContain("extraImprint");
  });
});

describe("Konto", () => {
  it("prüft Länge, Wiederholung und Unterschied zum alten Passwort", () => {
    const base = { currentPassword: "alt-und-geheim-1", newPassword: "neu-und-geheim-2", confirmPassword: "neu-und-geheim-2" };
    expect(passwordFormSchema.safeParse(base).success).toBe(true);
    expect(paths(passwordFormSchema.safeParse({ ...base, newPassword: "kurz", confirmPassword: "kurz" }))).toContain("newPassword");
    expect(paths(passwordFormSchema.safeParse({ ...base, confirmPassword: "anders-und-lang" }))).toContain("confirmPassword");
    expect(paths(passwordFormSchema.safeParse({ ...base, newPassword: base.currentPassword, confirmPassword: base.currentPassword }))).toContain("newPassword");
    expect(paths(passwordFormSchema.safeParse({ ...base, currentPassword: "" }))).toContain("currentPassword");
  });

  it("akzeptiert sechsstellige Codes auch mit Leerzeichen", () => {
    expect(totpCodeSchema.parse("123 456")).toBe("123456");
    expect(totpCodeSchema.safeParse("12345").success).toBe(false);
    expect(totpCodeSchema.safeParse("12345a").success).toBe(false);
  });
});

describe("expenseFormSchema", () => {
  const valid = {
    date: "2026-11-30",
    vendor: " Hosting AG ",
    description: "Server November",
    category: "Software und Hosting",
    documentNumber: "",
    net: "100",
    vat: "22,00",
    vendorCountry: "it",
  };

  it("wandelt das Formular in die Eingabe des Moduls um", () => {
    expect(expenseFormSchema.parse(valid)).toEqual({
      date: "2026-11-30",
      vendor: "Hosting AG",
      description: "Server November",
      category: "Software und Hosting",
      documentNumber: null,
      netCents: 10_000,
      vatCents: 2200,
      vendorCountry: "IT",
    });
  });

  it("behandelt leere IVA als 0 und leeres Land als nicht angegeben", () => {
    const parsed = expenseFormSchema.parse({ ...valid, vat: "", vendorCountry: "" });
    expect(parsed.vatCents).toBe(0);
    expect(parsed.vendorCountry).toBeNull();
  });

  it("meldet Fehler am jeweiligen Feld", () => {
    const result = expenseFormSchema.safeParse({ ...valid, date: "30.11.2026", vendor: "", net: "-5", vat: "abc", vendorCountry: "Italien" });
    expect(paths(result)).toEqual(expect.arrayContaining(["date", "vendor", "net", "vat", "vendorCountry"]));
    expect(paths(expenseFormSchema.safeParse({ ...valid, net: "" }))).toContain("net");
    expect(paths(expenseFormSchema.safeParse({ ...valid, net: "0", vat: "5" }))).toContain("net");
  });
});

describe("thresholdLevel", () => {
  it("stuft die Fernverkaufsschwelle ganzzahlig ein", () => {
    expect(thresholdLevel(0, 1_000_000, false)).toBe("ok");
    expect(thresholdLevel(799_999, 1_000_000, false)).toBe("ok");
    expect(thresholdLevel(800_000, 1_000_000, false)).toBe("approaching");
    expect(thresholdLevel(999_999, 1_000_000, false)).toBe("approaching");
    // Genau die Schwelle gilt noch nicht als ueberschritten (Art. 59c MwStSystRL); erst ein Cent darueber.
    expect(thresholdLevel(1_000_000, 1_000_000, false)).toBe("approaching");
    expect(thresholdLevel(1_000_001, 1_000_000, false)).toBe("reached");
    expect(thresholdLevel(5, 1_000_000, true)).toBe("registered");
  });
});
