import { describe, expect, it } from "vitest";
import {
  breadcrumbJsonLd,
  centsToDecimal,
  deliveryWindow,
  excerpt,
  listingHref,
  parsePage,
  parseQuery,
  parseSort,
  productJsonLd,
  serializeJsonLd,
  taxHint,
  toParagraphs,
} from "./listing";

describe("URL-Parameter der Listen", () => {
  it("liest die Seitenzahl und faellt bei Unsinn auf 1 zurueck", () => {
    expect(parsePage("3")).toBe(3);
    expect(parsePage(["4", "9"])).toBe(4);
    for (const bad of [undefined, "", "0", "-2", "1.5", "abc", "1e3", "9999999"]) expect(parsePage(bad)).toBe(1);
  });

  it("akzeptiert nur bekannte Sortierungen", () => {
    expect(parseSort("price_asc")).toBe("price_asc");
    expect(parseSort("name")).toBe("name");
    expect(parseSort("drop table")).toBe("newest");
    expect(parseSort(undefined)).toBe("newest");
  });

  it("bereinigt den Suchbegriff", () => {
    expect(parseQuery("  rote   Tasche \n")).toBe("rote Tasche");
    expect(parseQuery(undefined)).toBe("");
    expect(parseQuery("x".repeat(500))).toHaveLength(120);
  });

  it("laesst Standardwerte aus der Adresse weg und kodiert den Suchbegriff", () => {
    expect(listingHref("/category/schuhe", {})).toBe("/category/schuhe");
    expect(listingHref("/category/schuhe", { sort: "newest", page: 1 })).toBe("/category/schuhe");
    expect(listingHref("/category/schuhe", { sort: "price_desc", page: 3 })).toBe("/category/schuhe?sort=price_desc&page=3");
    expect(listingHref("/search", { q: "a&b c", page: 2 })).toBe("/search?q=a%26b+c&page=2");
  });
});

describe("taxHint", () => {
  it("nennt im Regime forfettario nie die Mehrwertsteuer", () => {
    expect(taxHint({ regime: "forfettario", pricesIncludeVat: true })).toBe("finalPrice");
    expect(taxHint({ regime: "forfettario", pricesIncludeVat: false })).toBe("atCheckout");
  });

  it("unterscheidet im Regime ordinario zwischen Brutto- und Nettopreisen", () => {
    expect(taxHint({ regime: "ordinario", pricesIncludeVat: true })).toBe("inclVat");
    expect(taxHint({ regime: "ordinario", pricesIncludeVat: false })).toBe("exclVat");
  });
});

describe("Texte", () => {
  it("trennt Absaetze an Leerzeilen und behaelt einfache Umbrueche", () => {
    expect(toParagraphs("Erster Absatz\r\nzweite Zeile\r\n\r\n\r\n  Zweiter Absatz  \n \n")).toEqual(["Erster Absatz\nzweite Zeile", "Zweiter Absatz"]);
    expect(toParagraphs("   ")).toEqual([]);
  });

  it("kuerzt Meta-Beschreibungen an der Wortgrenze", () => {
    expect(excerpt("Kurz  und\nknapp")).toBe("Kurz und knapp");
    const long = excerpt("Wort ".repeat(100), 50);
    expect(long.length).toBeLessThanOrEqual(50);
    expect(long.endsWith("Wort…")).toBe(true);
  });
});

describe("deliveryWindow", () => {
  const rate = (countries: string[], min: number, max: number, active = true) => ({ active, countries, deliveryDaysMin: min, deliveryDaysMax: max });

  it("bildet die Spanne ueber alle aktiven Tarife der Lieferlaender", () => {
    expect(deliveryWindow([rate(["IT"], 2, 4), rate(["DE", "AT"], 4, 7), rate(["US"], 10, 20), rate(["FR"], 1, 2, false)], ["IT", "de"])).toEqual({ min: 2, max: 7 });
  });

  it("liefert null, wenn sich nichts ableiten laesst", () => {
    expect(deliveryWindow([], ["IT"])).toBeNull();
    expect(deliveryWindow([rate(["IT"], 2, 4, false)], ["IT"])).toBeNull();
    expect(deliveryWindow([rate(["US"], 2, 4)], ["IT"])).toBeNull();
    expect(deliveryWindow([rate(["IT"], 5, 3)], ["IT"])).toBeNull();
    expect(deliveryWindow([rate(["IT"], 0, 0)], ["IT"])).toBeNull();
  });
});

describe("JSON-LD", () => {
  it("kodiert Zeichen, mit denen sich das script-Element verlassen liesse", () => {
    const out = serializeJsonLd({ name: '</script><script>alert("x")</script>', note: "a & b <!-- \u2028" });
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(out)).toEqual({ name: '</script><script>alert("x")</script>', note: "a & b <!-- \u2028" });
  });

  it("gibt Preise als Dezimalzahl mit Punkt aus", () => {
    expect(centsToDecimal(1299)).toBe("12.99");
    expect(centsToDecimal(5)).toBe("0.05");
    expect(centsToDecimal(100000)).toBe("1000.00");
    expect(centsToDecimal(-250)).toBe("-2.50");
  });

  it("baut eine BreadcrumbList mit fortlaufenden Positionen", () => {
    const data = breadcrumbJsonLd([
      { name: "Start", url: "https://shop.example/de" },
      { name: "Schuhe", url: "https://shop.example/de/category/schuhe" },
    ]);
    expect(data["@type"]).toBe("BreadcrumbList");
    expect(data.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Start", item: "https://shop.example/de" },
      { "@type": "ListItem", position: 2, name: "Schuhe", item: "https://shop.example/de/category/schuhe" },
    ]);
  });

  const base = {
    name: "Tasche",
    description: "Eine Tasche.",
    url: "https://shop.example/de/product/tasche",
    brand: "Marke",
    categoryName: "Taschen",
    images: ["https://cdn.example/a.jpg"],
    currency: "EUR",
    variants: [
      { sku: "T-1", priceCents: 4990, available: true, allowBackorder: false, stock: 3 },
      { sku: "T-2", priceCents: 5990, available: true, allowBackorder: true, stock: 0 },
      { sku: "T-3", priceCents: 6990, available: false, allowBackorder: false, stock: 0 },
    ],
  };

  it("erzeugt ein Offer je Variante mit Preis, Waehrung und Verfuegbarkeit", () => {
    const data = productJsonLd({ ...base, vatIncluded: true });
    expect(data["@type"]).toBe("Product");
    expect(data.brand).toEqual({ "@type": "Brand", name: "Marke" });
    expect(data.image).toEqual(["https://cdn.example/a.jpg"]);
    const offers = data.offers as Record<string, unknown>[];
    expect(offers.map((offer) => [offer.sku, offer.price, offer.priceCurrency, offer.availability])).toEqual([
      ["T-1", "49.90", "EUR", "https://schema.org/InStock"],
      ["T-2", "59.90", "EUR", "https://schema.org/BackOrder"],
      ["T-3", "69.90", "EUR", "https://schema.org/OutOfStock"],
    ]);
    expect(offers[0]?.priceSpecification).toMatchObject({ valueAddedTaxIncluded: true, price: "49.90" });
    // Es gibt keine Bewertungen im System - also auch keine in den strukturierten Daten.
    expect(data).not.toHaveProperty("aggregateRating");
    expect(data).not.toHaveProperty("review");
  });

  it("macht im Regime forfettario keine Aussage zur Mehrwertsteuer und laesst leere Angaben weg", () => {
    const data = productJsonLd({ ...base, brand: null, categoryName: null, images: [], vatIncluded: null });
    const offers = data.offers as Record<string, unknown>[];
    expect(offers[0]).not.toHaveProperty("priceSpecification");
    expect(data).not.toHaveProperty("brand");
    expect(data).not.toHaveProperty("category");
    expect(data).not.toHaveProperty("image");
  });
});
