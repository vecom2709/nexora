import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { zodFieldErrors } from "@/lib/ui/action";
import {
  basisPointsToPercent,
  mappingToFormValues,
  parseFeedSourceOptions,
  parseMappingForm,
  percentToBasisPoints,
  suggestMapping,
} from "./feed-mapping";
import { parseKeyValueLines, parseSupplierForm } from "./supplier-input";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function fieldErrorsOf(fn: () => unknown): Record<string, string[]> {
  try {
    fn();
  } catch (error) {
    if (error instanceof ZodError) return zodFieldErrors(error);
    throw error;
  }
  throw new Error("Es wurde kein Fehler geworfen.");
}

describe("parseMappingForm", () => {
  it("wandelt eine vollstaendige CSV-Maske in ein FeedMapping", () => {
    const mapping = parseMappingForm(
      form({
        delimiter: "semicolon",
        itemPath: "catalog.product",
        supplierSku: " Codice ",
        name: "Nome",
        description: "Descrizione",
        cost: "Prezzo",
        costFormat: "decimal",
        stock: "Giacenza",
        ean: "EAN",
        imageUrl: "Immagine",
        weightGrams: "Peso",
        brand: "Marca",
        category: "Categoria",
        markupPercent: "35",
        createMissing: "on",
      }),
      "csv",
    );
    expect(mapping).toEqual({
      delimiter: ";",
      fields: {
        supplierSku: "Codice",
        name: "Nome",
        description: "Descrizione",
        costDecimal: "Prezzo",
        stock: "Giacenza",
        ean: "EAN",
        imageUrl: "Immagine",
        weightGrams: "Peso",
        brand: "Marca",
        category: "Categoria",
      },
      markupBp: 3500,
      createMissing: true,
    });
  });

  it("laesst nicht zugeordnete Felder, automatisches Trennzeichen und leeren Aufschlag weg", () => {
    const mapping = parseMappingForm(form({ delimiter: "auto", supplierSku: "sku", stock: "qty", name: "", markupPercent: "" }), "csv");
    expect(mapping).toEqual({ fields: { supplierSku: "sku", stock: "qty" }, createMissing: false });
    expect("markupBp" in mapping).toBe(false);
    expect("delimiter" in mapping).toBe(false);
  });

  it("unterscheidet Cent- und Dezimalpreise", () => {
    expect(parseMappingForm(form({ supplierSku: "sku", cost: "ek", costFormat: "cents" }), "csv").fields).toEqual({ supplierSku: "sku", costCents: "ek" });
    expect(parseMappingForm(form({ supplierSku: "sku", cost: "ek" }), "csv").fields).toEqual({ supplierSku: "sku", costDecimal: "ek" });
  });

  it("uebernimmt bei XML den Artikel-Pfad und ignoriert das Trennzeichen", () => {
    const mapping = parseMappingForm(form({ delimiter: "comma", itemPath: " catalog.products.product ", supplierSku: "code" }), "xml");
    expect(mapping).toEqual({ itemPath: "catalog.products.product", fields: { supplierSku: "code" }, createMissing: false });
  });

  it("speichert den Tabulator in der vom Modul verstandenen Schreibweise", () => {
    expect(parseMappingForm(form({ delimiter: "tab", supplierSku: "sku" }), "csv").delimiter).toBe("tab");
    expect(parseMappingForm(form({ delimiter: "pipe", supplierSku: "sku" }), "csv").delimiter).toBe("|");
  });

  it("ein Aufschlag von 0 % bleibt erhalten (Preis = Einkaufspreis), leer bedeutet keine Preisbildung", () => {
    expect(parseMappingForm(form({ supplierSku: "sku", markupPercent: "0" }), "csv").markupBp).toBe(0);
    expect(parseMappingForm(form({ supplierSku: "sku", markupPercent: "12,5" }), "csv").markupBp).toBe(1250);
  });

  it("meldet Fehler am jeweiligen Feld", () => {
    expect(fieldErrorsOf(() => parseMappingForm(form({ supplierSku: "  " }), "csv"))).toHaveProperty("supplierSku");
    expect(fieldErrorsOf(() => parseMappingForm(form({ supplierSku: "sku", markupPercent: "abc" }), "csv"))).toHaveProperty("markupPercent");
    expect(fieldErrorsOf(() => parseMappingForm(form({ supplierSku: "sku", markupPercent: "1000,01" }), "csv"))).toHaveProperty("markupPercent");
    expect(fieldErrorsOf(() => parseMappingForm(form({ supplierSku: "sku", delimiter: "::" }), "csv"))).toHaveProperty("delimiter");
  });

  it("verlangt Bezeichnung und Einkaufspreis, wenn neue Artikel angelegt werden sollen", () => {
    const errors = fieldErrorsOf(() => parseMappingForm(form({ supplierSku: "sku", createMissing: "on" }), "csv"));
    expect(Object.keys(errors).sort()).toEqual(["cost", "name"]);
  });

  it("akzeptiert auch ein einfaches Objekt als Quelle", () => {
    expect(parseMappingForm({ supplierSku: "sku", createMissing: true, name: "n", cost: "c" }, "csv")).toEqual({
      fields: { supplierSku: "sku", name: "n", costDecimal: "c" },
      createMissing: true,
    });
  });
});

describe("mappingToFormValues", () => {
  it("ist die Umkehrung von parseMappingForm", () => {
    const original = {
      delimiter: ";",
      fields: { supplierSku: "Codice", name: "Nome", costCents: "PrezzoCent", stock: "Giacenza" },
      markupBp: 1250,
      createMissing: true,
    };
    const values = mappingToFormValues(original);
    expect(values).toMatchObject({ delimiter: "semicolon", cost: "PrezzoCent", costFormat: "cents", markupPercent: "12,5", createMissing: true });
    expect(parseMappingForm(values, "csv")).toEqual(original);
  });

  it("liefert leere Startwerte ohne gespeicherte Zuordnung", () => {
    expect(mappingToFormValues(null)).toMatchObject({ delimiter: "auto", supplierSku: "", costFormat: "decimal", markupPercent: "", createMissing: false });
  });

  it("erkennt den Tabulator in allen Schreibweisen", () => {
    for (const delimiter of ["tab", "\\t", "\t"]) {
      expect(mappingToFormValues({ delimiter, fields: { supplierSku: "x" } }).delimiter).toBe("tab");
    }
  });
});

describe("parseFeedSourceOptions", () => {
  it("liefert nur die Angabe, die zum Format passt", () => {
    expect(parseFeedSourceOptions(form({ delimiter: "comma", itemPath: "a.b" }), "csv")).toEqual({ delimiter: "," });
    expect(parseFeedSourceOptions(form({ delimiter: "comma", itemPath: "a.b" }), "xml")).toEqual({ itemPath: "a.b" });
    expect(parseFeedSourceOptions(form({}), "csv")).toEqual({});
  });
});

describe("Prozent <-> Basispunkte", () => {
  it("rechnet in beide Richtungen", () => {
    expect(percentToBasisPoints("35")).toBe(3500);
    expect(percentToBasisPoints("12.5 %")).toBe(1250);
    expect(percentToBasisPoints("0,05")).toBe(5);
    expect(percentToBasisPoints("1000")).toBe(100_000);
    expect(percentToBasisPoints("")).toBeUndefined();
    expect(percentToBasisPoints("-5")).toBeNull();
    expect(percentToBasisPoints("1001")).toBeNull();
    expect(basisPointsToPercent(3500)).toBe("35");
    expect(basisPointsToPercent(1250)).toBe("12,5");
    expect(basisPointsToPercent(5)).toBe("0,05");
    expect(basisPointsToPercent(undefined)).toBe("");
  });
});

describe("suggestMapping", () => {
  it("schlaegt Spalten anhand gaengiger Namen vor und vergibt jede Spalte nur einmal", () => {
    expect(suggestMapping(["Artikelnummer", "Bezeichnung", "EK", "Bestand", "Barcode", "Marke", "Sonstiges"])).toEqual({
      supplierSku: "Artikelnummer",
      name: "Bezeichnung",
      cost: "EK",
      stock: "Bestand",
      ean: "Barcode",
      brand: "Marke",
    });
  });

  it("nutzt bei XML-Pfaden den letzten Teil und Teiltreffer", () => {
    expect(suggestMapping(["product.sku", "product.product_name", "product.stock_qty"])).toEqual({
      supplierSku: "product.sku",
      name: "product.product_name",
      stock: "product.stock_qty",
    });
  });

  it("liefert nichts bei unbekannten Spalten", () => {
    expect(suggestMapping(["foo", "bar"])).toEqual({});
  });
});

describe("parseSupplierForm", () => {
  const base = { code: "acme-1", name: "Acme", type: "csv_feed", leadTimeDays: "3", syncIntervalMinutes: "60", feedUrl: "https://feeds.example.com/a.csv" };

  it("normalisiert Code, Land und leere Felder; Zugangsdaten bleiben ohne Angabe unveraendert", () => {
    const input = parseSupplierForm(form({ ...base, country: "it", orderEmail: "", active: "on", adapter: "ignored" }));
    expect(input).toEqual({
      code: "ACME-1",
      name: "Acme",
      type: "csv_feed",
      adapter: null,
      orderEmail: null,
      feedUrl: "https://feeds.example.com/a.csv",
      country: "IT",
      vatNumber: null,
      leadTimeDays: 3,
      syncIntervalMinutes: 60,
      autoForward: false,
      active: true,
      notes: null,
    });
    expect("credentials" in input).toBe(false);
  });

  it("bildet die Zugangsdaten je Modus", () => {
    expect(parseSupplierForm(form({ ...base, credentialMode: "basic", credUsername: " u ", credPassword: " p " })).credentials).toEqual({ username: "u", password: " p " });
    expect(parseSupplierForm(form({ ...base, credentialMode: "bearer", credToken: " t " })).credentials).toEqual({ bearerToken: "t" });
    expect(parseSupplierForm(form({ ...base, credentialMode: "header", credHeaderName: "X-Api-Key", credHeaderValue: "v" })).credentials).toEqual({
      headerName: "X-Api-Key",
      headerValue: "v",
    });
    expect(parseSupplierForm(form({ ...base, credentialMode: "custom", credCustom: "apiKey=1\n# Kommentar\n\nshop = 2=3" })).credentials).toEqual({ apiKey: "1", shop: "2=3" });
    expect(parseSupplierForm(form({ ...base, credentialMode: "clear" })).credentials).toBeNull();
  });

  it("meldet Fehler am Feld", () => {
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, type: "api" })))).toHaveProperty("adapter");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, feedUrl: "https://user:pw@example.com/a.csv" })))).toHaveProperty("feedUrl");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, feedUrl: "" })))).toHaveProperty("feedUrl");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, leadTimeDays: "-1" })))).toHaveProperty("leadTimeDays");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, code: "zu lang mit leerzeichen" })))).toHaveProperty("code");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, orderEmail: "keine-adresse" })))).toHaveProperty("orderEmail");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, credentialMode: "basic" })))).toHaveProperty("credPassword");
    expect(fieldErrorsOf(() => parseSupplierForm(form({ ...base, credentialMode: "custom", credCustom: "ohne-gleich" })))).toHaveProperty("credCustom");
  });

  it("parseKeyValueLines lehnt leere und fehlerhafte Eingaben ab", () => {
    expect(parseKeyValueLines("")).toBeNull();
    expect(parseKeyValueLines("=wert")).toBeNull();
    expect(parseKeyValueLines("a=")).toEqual({ a: "" });
  });
});
