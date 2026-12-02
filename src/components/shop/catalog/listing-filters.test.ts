import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  centsToEuroParam,
  deliveryChoices,
  EMPTY_FILTERS,
  listingHref,
  maxLeadTimeFor,
  parseEuroParam,
  parseFilters,
  parseSearchSort,
  parseSort,
  productJsonLd,
  withoutFilter,
} from "./listing";

describe("Filter aus der URL", () => {
  it("liest Preise in Euro als Cent und vertauscht vertauschte Grenzen", () => {
    expect(parseEuroParam("12")).toBe(1200);
    expect(parseEuroParam("12,5")).toBe(1250);
    expect(parseEuroParam("0.99")).toBe(99);
    expect(parseEuroParam("-1")).toBeNull();
    expect(parseEuroParam("1e3")).toBeNull();
    expect(parseEuroParam("12.345")).toBeNull();
    expect(parseEuroParam(undefined)).toBeNull();
    expect(parseFilters({ min: "50", max: "10" })).toMatchObject({ minCents: 1000, maxCents: 5000 });
    expect(centsToEuroParam(1250)).toBe("12.5");
    expect(centsToEuroParam(1205)).toBe("12.05");
    expect(centsToEuroParam(1200)).toBe("12");
  });

  it("liest Verfuegbarkeit, Lieferzeit und Merkmale robust", () => {
    const filters = parseFilters({ stock: "1", days: "7", o: ["Colore:Rosso", "Colore:Blu", "Colore:Rosso", "Taglia: M ", "kaputt", ":leer", "Leer:"] });
    expect(filters).toEqual({ minCents: null, maxCents: null, inStock: true, maxDays: 7, options: { Colore: ["Rosso", "Blu"], Taglia: ["M"] } });
    expect(activeFilterCount(filters)).toBe(5);
    expect(parseFilters({ stock: "yes", days: "abc" })).toEqual(EMPTY_FILTERS);
    // Hoechstens 8 Merkmale.
    const many = parseFilters({ o: Array.from({ length: 12 }, (_, i) => `M${i}:v`) });
    expect(Object.keys(many.options)).toHaveLength(8);
  });

  it("baut Adressen mit Filtern und entfernt einzelne Filter", () => {
    const filters = parseFilters({ min: "10", stock: "1", o: ["Colore:Rosso", "Colore:Blu"] });
    expect(listingHref("/category/x", { filters, sort: "price_asc", page: 2 })).toBe("/category/x?sort=price_asc&min=10&stock=1&o=Colore%3ARosso&o=Colore%3ABlu&page=2");
    expect(listingHref("/search", { q: "lampada", sort: "relevance", defaultSort: "relevance", extra: { cat: "cucina" } })).toBe("/search?q=lampada&cat=cucina");
    expect(withoutFilter(filters, { kind: "option", name: "Colore", value: "Rosso" }).options).toEqual({ Colore: ["Blu"] });
    expect(withoutFilter(withoutFilter(filters, { kind: "option", name: "Colore", value: "Rosso" }), { kind: "option", name: "Colore", value: "Blu" }).options).toEqual({});
    expect(withoutFilter(filters, { kind: "stock" }).inStock).toBe(false);
    expect(withoutFilter(filters, { kind: "min" }).minCents).toBeNull();
  });

  it("leitet die Lieferzeit-Auswahl nur aus bekannter Versanddauer ab", () => {
    expect(deliveryChoices([0, 3, 3, 10], 5)).toEqual([5, 8, 15]);
    expect(deliveryChoices([0, 3], null)).toEqual([]);
    expect(maxLeadTimeFor(8, 5)).toBe(3);
    expect(maxLeadTimeFor(3, 5)).toBe(-1);
    expect(maxLeadTimeFor(null, 5)).toBeNull();
    expect(maxLeadTimeFor(8, null)).toBeNull();
  });

  it("kennt die Relevanz-Sortierung nur in der Suche", () => {
    expect(parseSearchSort(undefined)).toBe("relevance");
    expect(parseSearchSort("price_asc")).toBe("price_asc");
    expect(parseSort("relevance")).toBe("newest");
  });
});

describe("Strukturierte Daten", () => {
  const base = {
    name: "Lampada",
    description: "Luce",
    url: "https://shop.example/it/product/lampada",
    brand: null,
    categoryName: null,
    images: [],
    currency: "EUR",
    vatIncluded: null,
    variants: [{ sku: "L-1", priceCents: 1999, available: true, allowBackorder: false, stock: 3 }],
  };

  it("gibt aggregateRating nur mit mindestens einer veroeffentlichten Bewertung aus", () => {
    expect(productJsonLd(base)).not.toHaveProperty("aggregateRating");
    expect(productJsonLd({ ...base, rating: { average: null, count: 0 } })).not.toHaveProperty("aggregateRating");
    expect(productJsonLd({ ...base, rating: { average: 4.25, count: 3 } }).aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: "4.3",
      reviewCount: 3,
      bestRating: 5,
      worstRating: 1,
    });
  });
});
