/** Reine Hilfsfunktionen fuer Produktlisten, Preishinweise und strukturierte Daten (ohne Server-Abhaengigkeiten). */

export const SORT_VALUES = ["newest", "price_asc", "price_desc", "name"] as const;
/** Sortierungen der Suche: zusaetzlich "relevance" (Standard der Suche). */
export const SEARCH_SORT_VALUES = ["relevance", ...SORT_VALUES] as const;
export type SortValue = (typeof SEARCH_SORT_VALUES)[number];
export const DEFAULT_SORT: SortValue = "newest";
export const DEFAULT_SEARCH_SORT: SortValue = "relevance";

type RawParam = string | string[] | undefined;

function first(value: RawParam): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Seitenzahl aus der URL; alles Ungueltige ergibt Seite 1. */
export function parsePage(value: RawParam): number {
  const raw = first(value);
  if (!raw || !/^\d{1,6}$/.test(raw)) return 1;
  return Math.max(1, Number(raw));
}

export function parseSort(value: RawParam): SortValue {
  const raw = first(value);
  return (SORT_VALUES as readonly string[]).includes(raw ?? "") ? (raw as SortValue) : DEFAULT_SORT;
}

/** Sortierung der Suche; ohne (gueltige) Angabe nach Relevanz. */
export function parseSearchSort(value: RawParam): SortValue {
  const raw = first(value);
  return (SEARCH_SORT_VALUES as readonly string[]).includes(raw ?? "") ? (raw as SortValue) : DEFAULT_SEARCH_SORT;
}

/** Suchbegriff aus der URL: getrimmt, Leerraum zusammengefasst, auf 120 Zeichen begrenzt. */
export function parseQuery(value: RawParam): string {
  return (first(value) ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
}

/* ------------------------------------------------------------------ */
/* Filter (URL-Parameter)                                              */
/* ------------------------------------------------------------------ */

/** Filterzustand aus der URL. Preise in Cent; maxDays = gewuenschte Lieferzeit gesamt (Bearbeitung + Versand). */
export type ListingFilterState = {
  minCents: number | null;
  maxCents: number | null;
  inStock: boolean;
  maxDays: number | null;
  /** Merkmal -> gewaehlte Werte (URL: o=Merkmal:Wert, mehrfach). */
  options: Record<string, string[]>;
};

export const EMPTY_FILTERS: ListingFilterState = { minCents: null, maxCents: null, inStock: false, maxDays: null, options: {} };

const MAX_OPTION_NAMES = 8;
const MAX_VALUES_PER_OPTION = 20;
const MAX_PRICE_CENTS = 100_000_000;

/** Euro-Betrag aus der URL ("12", "12.5", "12,50") in Cent; Ungueltiges ergibt null. */
export function parseEuroParam(value: RawParam): number | null {
  const raw = (first(value) ?? "").trim().replace(",", ".");
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(raw)) return null;
  const [euros = "0", cents = ""] = raw.split(".");
  const total = Number(euros) * 100 + Number(cents.padEnd(2, "0"));
  return Number.isSafeInteger(total) && total <= MAX_PRICE_CENTS ? total : null;
}

/** Cent als Euro-Wert fuer die URL bzw. ein Eingabefeld ("1250" -> "12.5", "1200" -> "12"). */
export function centsToEuroParam(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  if (rest === 0) return String(whole);
  return `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}`;
}

function allValues(value: RawParam): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** Liest Preis, Verfuegbarkeit, Lieferzeit und Merkmalsfilter; alles Ungueltige wird ignoriert. */
export function parseFilters(query: Record<string, RawParam>): ListingFilterState {
  let minCents = parseEuroParam(query.min);
  let maxCents = parseEuroParam(query.max);
  if (minCents !== null && maxCents !== null && minCents > maxCents) [minCents, maxCents] = [maxCents, minCents];
  const daysRaw = first(query.days);
  const maxDays = daysRaw && /^\d{1,3}$/.test(daysRaw) ? Number(daysRaw) : null;
  const options: Record<string, string[]> = {};
  for (const entry of allValues(query.o).slice(0, MAX_OPTION_NAMES * MAX_VALUES_PER_OPTION)) {
    const separator = entry.indexOf(":");
    if (separator <= 0) continue;
    const name = entry.slice(0, separator).trim().slice(0, 60);
    const value = entry.slice(separator + 1).trim().slice(0, 100);
    if (!name || !value) continue;
    const list = options[name] ?? (Object.keys(options).length < MAX_OPTION_NAMES ? [] : null);
    if (!list || list.includes(value) || list.length >= MAX_VALUES_PER_OPTION) continue;
    list.push(value);
    options[name] = list;
  }
  return { minCents, maxCents, inStock: first(query.stock) === "1", maxDays, options };
}

export function activeFilterCount(filters: ListingFilterState): number {
  return (
    (filters.minCents !== null ? 1 : 0) +
    (filters.maxCents !== null ? 1 : 0) +
    (filters.inStock ? 1 : 0) +
    (filters.maxDays !== null ? 1 : 0) +
    Object.values(filters.options).reduce((sum, values) => sum + values.length, 0)
  );
}

function appendFilters(search: URLSearchParams, filters: ListingFilterState | undefined): void {
  if (!filters) return;
  if (filters.minCents !== null) search.set("min", centsToEuroParam(filters.minCents));
  if (filters.maxCents !== null) search.set("max", centsToEuroParam(filters.maxCents));
  if (filters.inStock) search.set("stock", "1");
  if (filters.maxDays !== null) search.set("days", String(filters.maxDays));
  for (const name of Object.keys(filters.options).sort()) {
    for (const value of filters.options[name] ?? []) search.append("o", `${name}:${value}`);
  }
}

export type FilterRemoval = { kind: "min" | "max" | "stock" | "days" } | { kind: "option"; name: string; value: string };

/** Filterzustand ohne einen bestimmten Filter (fuer "Filter entfernen"-Links). */
export function withoutFilter(filters: ListingFilterState, remove: FilterRemoval): ListingFilterState {
  switch (remove.kind) {
    case "min":
      return { ...filters, minCents: null };
    case "max":
      return { ...filters, maxCents: null };
    case "stock":
      return { ...filters, inStock: false };
    case "days":
      return { ...filters, maxDays: null };
    case "option": {
      const options: Record<string, string[]> = {};
      for (const [name, values] of Object.entries(filters.options)) {
        const rest = name === remove.name ? values.filter((value) => value !== remove.value) : values;
        if (rest.length > 0) options[name] = rest;
      }
      return { ...filters, options };
    }
  }
}

/**
 * Lieferzeit-Auswahl: je vorkommender Bearbeitungszeit der Lieferanten die Gesamtzeit (Bearbeitung + laengste
 * Versanddauer). Ohne bekannte Versanddauer gibt es keine Auswahl (Lieferzeit unbekannt).
 */
export function deliveryChoices(leadTimes: readonly number[], shippingDaysMax: number | null): number[] {
  if (shippingDaysMax === null) return [];
  return [...new Set(leadTimes.map((lead) => lead + shippingDaysMax))].sort((a, b) => a - b).slice(0, 6);
}

/**
 * Gesamt-Lieferzeit -> Hoechstwert der Bearbeitungszeit fuer die Katalogabfrage. null = kein Filter
 * (keine Angabe oder Versanddauer unbekannt); liegt der Wunsch unter der Versanddauer, passt kein Produkt (-1).
 */
export function maxLeadTimeFor(maxDays: number | null, shippingDaysMax: number | null): number | null {
  if (maxDays === null || shippingDaysMax === null) return null;
  return maxDays >= shippingDaysMax ? maxDays - shippingDaysMax : -1;
}

/** Adresse einer Listenansicht; Standardwerte (Seite 1, Standardsortierung, leere Suche, keine Filter) erscheinen nicht in der URL. */
export function listingHref(
  basePath: string,
  params: {
    q?: string;
    sort?: SortValue;
    page?: number;
    filters?: ListingFilterState;
    defaultSort?: SortValue;
    /** Weitere feste Parameter der Liste (z. B. Kategorie der Suche: { cat: "cucina" }). */
    extra?: Readonly<Record<string, string>>;
  },
): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  for (const [key, value] of Object.entries(params.extra ?? {})) if (value) search.set(key, value);
  if (params.sort && params.sort !== (params.defaultSort ?? DEFAULT_SORT)) search.set("sort", params.sort);
  appendFilters(search, params.filters);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export type TaxHint = "inclVat" | "exclVat" | "finalPrice" | "atCheckout";

/**
 * Preishinweis je Steuereinstellung. Im Regime forfettario wird keine Umsatzsteuer ausgewiesen -
 * dort darf der Hinweis nicht "inkl. MwSt." lauten, sondern bleibt neutral.
 */
export function taxHint(tax: { regime: "forfettario" | "ordinario"; pricesIncludeVat: boolean }): TaxHint {
  if (tax.regime === "forfettario") return tax.pricesIncludeVat ? "finalPrice" : "atCheckout";
  return tax.pricesIncludeVat ? "inclVat" : "exclVat";
}

/** Beschreibungstext in Absaetze zerlegen (Leerzeile = neuer Absatz); einfache Umbrueche bleiben im Absatz erhalten. */
export function toParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

/** Kurztext fuer Meta-Beschreibungen: Leerraum zusammengefasst, an der Wortgrenze gekuerzt. */
export function excerpt(text: string, maxLength = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxLength) return flat;
  const cut = flat.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:–-]+$/, "")}…`;
}

/** Spanne der Lieferzeit ueber alle aktiven Versandtarife, die in ein Lieferland des Shops gelten. */
export function deliveryWindow(
  rates: readonly { active: boolean; countries: readonly string[]; deliveryDaysMin: number; deliveryDaysMax: number }[],
  shipToCountries: readonly string[],
): { min: number; max: number } | null {
  const allowed = new Set(shipToCountries.map((country) => country.toUpperCase()));
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  for (const rate of rates) {
    if (!rate.active || !rate.countries.some((country) => allowed.has(country.toUpperCase()))) continue;
    if (!Number.isInteger(rate.deliveryDaysMin) || !Number.isInteger(rate.deliveryDaysMax)) continue;
    if (rate.deliveryDaysMin < 0 || rate.deliveryDaysMax < rate.deliveryDaysMin) continue;
    min = Math.min(min, rate.deliveryDaysMin);
    max = Math.max(max, rate.deliveryDaysMax);
  }
  return Number.isFinite(min) && max > 0 ? { min, max } : null;
}

/**
 * JSON fuer <script type="application/ld+json">. Zeichen, mit denen sich das Skript-Element verlassen liesse
 * ("</script>", "<!--") oder die in JavaScript-Zeichenketten problematisch sind, werden als \uXXXX kodiert.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Cent als Dezimalzahl mit Punkt ("1299" -> "12.99"), wie schema.org es fuer `price` erwartet. */
export function centsToDecimal(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export type JsonLdCrumb = { name: string; url: string };

export function breadcrumbJsonLd(crumbs: readonly JsonLdCrumb[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };
}

export type JsonLdProductInput = {
  name: string;
  description: string;
  url: string;
  brand: string | null;
  categoryName: string | null;
  images: readonly string[];
  currency: string;
  /** Nur im Regime ordinario gesetzt: Preise enthalten Umsatzsteuer (true) oder nicht (false). */
  vatIncluded: boolean | null;
  variants: readonly { sku: string; priceCents: number; available: boolean; allowBackorder: boolean; stock: number }[];
};

function availabilityOf(variant: { available: boolean; allowBackorder: boolean; stock: number }): string {
  if (!variant.available) return "https://schema.org/OutOfStock";
  return variant.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/BackOrder";
}

/**
 * Product mit einem Offer je Variante. aggregateRating nur mit mindestens einer veroeffentlichten Bewertung
 * aus einem verifizierten Kauf - ohne echte Bewertungen wird nichts ausgegeben.
 */
export function productJsonLd(input: JsonLdProductInput & { rating?: { average: number | null; count: number } | null }): Record<string, unknown> {
  const rating = input.rating && input.rating.count > 0 && input.rating.average !== null ? input.rating : null;
  const offers = input.variants.map((variant) => ({
    "@type": "Offer",
    url: input.url,
    sku: variant.sku,
    price: centsToDecimal(variant.priceCents),
    priceCurrency: input.currency,
    availability: availabilityOf(variant),
    itemCondition: "https://schema.org/NewCondition",
    ...(input.vatIncluded === null
      ? {}
      : {
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: centsToDecimal(variant.priceCents),
            priceCurrency: input.currency,
            valueAddedTaxIncluded: input.vatIncluded,
          },
        }),
  }));
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
    description: input.description,
    url: input.url,
    ...(input.images.length > 0 ? { image: [...input.images] } : {}),
    ...(input.brand ? { brand: { "@type": "Brand", name: input.brand } } : {}),
    ...(input.categoryName ? { category: input.categoryName } : {}),
    ...(rating
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: (Math.round((rating.average ?? 0) * 10) / 10).toFixed(1),
            reviewCount: rating.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    offers,
  };
}
