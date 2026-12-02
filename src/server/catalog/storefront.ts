import "server-only";
import { and, asc, count, desc, eq, exists, gte, ilike, inArray, isNotNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { categories, categoryTranslations, orderItems, orders, productImages, productTranslations, products, suppliers, variants } from "@/db/schema";
import type { Locale } from "@/lib/countries";
import type { CatalogCategory, CatalogProduct, CatalogProductSummary, CatalogVariant, ProductListQuery } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { buildVocabulary, suggestCorrection } from "./fuzzy";
import { displayableCompareAtCents, lowestPriceLast30Days, omnibusReducedVariantIds, reducedCandidateCondition } from "./omnibus";
import { bestLocaleSql, likePattern, localeSchema, parseInput, pickTranslation, searchTerms } from "./shared";
import { isShopVisible, shopVisibleCondition } from "./visibility";

export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 60;

/** Sortierungen der Shop-Listen; "relevance" wirkt nur bei einer Suche (sonst wie "newest"). */
export const SHOP_SORTS = ["newest", "price_asc", "price_desc", "name", "relevance"] as const;
export type ShopSort = (typeof SHOP_SORTS)[number];

/** Hoechstzahl der Filter je Merkmal bzw. Merkmale insgesamt (URL-Eingaben bleiben begrenzt). */
export const MAX_OPTION_FILTERS = 8;
export const MAX_OPTION_VALUES = 20;

/** Filter der Kategorie- und Suchseiten (alle optional, serverseitig ausgewertet). */
export type ListingFilters = {
  /** "Ab"-Preis (guenstigste aktive Variante) in Cent, inklusive Grenzen. */
  minPriceCents?: number | null;
  maxPriceCents?: number | null;
  /** Nur sofort lieferbare Produkte (Bestand > 0 oder Nachlieferung erlaubt). */
  inStockOnly?: boolean;
  /** Hoechste Bearbeitungszeit des Lieferanten in Tagen (Lieferzeit = Bearbeitung + Versand). */
  maxLeadTimeDays?: number | null;
  /** Variantenmerkmale: Name -> erlaubte Werte (innerhalb eines Merkmals ODER, zwischen Merkmalen UND). */
  options?: Record<string, string[]>;
  /** Nur Produkte mit Streichpreis. */
  onSale?: boolean;
};

export type ShopListQuery = Omit<ProductListQuery, "sort"> & ListingFilters & { sort?: ShopSort };
export type ProductListResult = { items: CatalogProductSummary[]; total: number; page: number; pageSize: number };

const priceSchema = z.number().int().min(0).max(100_000_000).nullish();

const filterSchema = z.object({
  minPriceCents: priceSchema,
  maxPriceCents: priceSchema,
  inStockOnly: z.boolean().optional(),
  maxLeadTimeDays: z.number().int().min(0).max(365).nullish(),
  options: z
    .record(z.string().trim().min(1).max(60), z.array(z.string().trim().min(1).max(100)).min(1).max(MAX_OPTION_VALUES))
    .refine((value) => Object.keys(value).length <= MAX_OPTION_FILTERS, "Zu viele Merkmalsfilter")
    .optional(),
  onSale: z.boolean().optional(),
});

const listQuerySchema = filterSchema.extend({
  locale: localeSchema,
  categorySlug: z.string().trim().min(1).max(200).optional(),
  search: z.string().max(500).optional(),
  featured: z.boolean().optional(),
  sort: z.enum(SHOP_SORTS).default("newest"),
  // Seitenwerte stammen aus der URL: ausserhalb des Bereichs wird begrenzt statt abgelehnt.
  page: z
    .number()
    .int()
    .optional()
    .transform((v) => Math.min(Math.max(v ?? 1, 1), 100_000)),
  pageSize: z
    .number()
    .int()
    .optional()
    .transform((v) => Math.min(Math.max(v ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE)),
});
type ValidListQuery = z.output<typeof listQuerySchema>;

const slugSchema = z.string().trim().min(1).max(200);
const idListSchema = z.array(z.string()).max(200);

type CategoryRow = typeof categories.$inferSelect;
type VariantRow = typeof variants.$inferSelect;

/** Sichtbare Kategorien: selbst aktiv und alle Vorfahren aktiv (inaktive Kategorie blendet ihren Teilbaum aus). */
async function loadVisibleCategories(db: DbOrTx): Promise<Map<string, CategoryRow>> {
  const rows = await db.select().from(categories);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const visible = new Map<string, CategoryRow>();
  for (const row of rows) {
    let current: CategoryRow | undefined = row;
    let ok = true;
    const seen = new Set<string>();
    while (current) {
      if (!current.active || seen.has(current.id)) {
        ok = false;
        break;
      }
      seen.add(current.id);
      if (!current.parentId) break;
      current = byId.get(current.parentId);
      // Verwaister Verweis auf eine geloeschte Elternkategorie: wie Wurzel behandeln.
    }
    if (ok) visible.set(row.id, row);
  }
  return visible;
}

/** Kategorie samt aller sichtbaren Unterkategorien. */
function withDescendants(rootId: string, visible: Map<string, CategoryRow>): string[] {
  const children = new Map<string, string[]>();
  for (const c of visible.values()) {
    if (!c.parentId) continue;
    const list = children.get(c.parentId) ?? [];
    list.push(c.id);
    children.set(c.parentId, list);
  }
  const result: string[] = [];
  const queue = [rootId];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    queue.push(...(children.get(id) ?? []));
  }
  return result;
}

function toCatalogVariant(v: VariantRow, lowest30: ReadonlyMap<string, number>): CatalogVariant {
  return {
    id: v.id,
    sku: v.sku,
    title: v.title,
    options: v.options,
    priceCents: v.priceCents,
    // Omnibus: Streichpreis = belegter 30-Tage-Tiefstpreis, sonst keiner (omnibus.ts).
    compareAtCents: displayableCompareAtCents(v, lowest30.get(v.id)),
    // Negativer Bestand (offene Nachlieferungen) wird nach aussen als 0 gezeigt.
    stock: Math.max(0, v.stock),
    allowBackorder: v.allowBackorder,
    available: v.active && (v.stock > 0 || v.allowBackorder),
    weightGrams: v.weightGrams,
  };
}

/** Guenstigste Variante bestimmt "ab"-Preis und Streichpreis. */
function cheapest(list: readonly VariantRow[]): VariantRow | null {
  let best: VariantRow | null = null;
  for (const v of list) {
    if (!best || v.priceCents < best.priceCents || (v.priceCents === best.priceCents && v.position < best.position)) best = v;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Abfragebausteine                                                    */
/* ------------------------------------------------------------------ */

/** Textsuche-Konfiguration je Sprache der gewaehlten Uebersetzung (eingebaute Snowball-Woerterbuecher, keine Erweiterung). */
const TS_CONFIG = sql`(case ${productTranslations.locale} when 'it' then 'italian' when 'de' then 'german' when 'en' then 'english' when 'fr' then 'french' when 'es' then 'spanish' else 'simple' end)::regconfig`;
const TS_DOCUMENT = sql`to_tsvector(${TS_CONFIG}, coalesce(${productTranslations.name}, '') || ' ' || coalesce(${productTranslations.description}, ''))`;

type ListContext = { db: DbOrTx; defaultLocale: Locale; visibleCategories: Map<string, CategoryRow> };

async function listContext(): Promise<ListContext> {
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  return { db, defaultLocale, visibleCategories: await loadVisibleCategories(db) };
}

/** Aggregat der aktiven Varianten; Produkte ohne aktive Variante erscheinen nicht im Shop. */
function variantAggregate(db: DbOrTx) {
  return db
    .select({
      productId: variants.productId,
      minPrice: sql<number>`min(${variants.priceCents})`.mapWith(Number).as("min_price"),
      available: sql<boolean>`bool_or(${variants.stock} > 0 or ${variants.allowBackorder})`.as("any_available"),
    })
    .from(variants)
    .where(eq(variants.active, true))
    .groupBy(variants.productId)
    .as("vagg");
}

function translationJoin(locale: Locale, defaultLocale: Locale): SQL {
  const join = and(
    eq(productTranslations.productId, products.id),
    eq(productTranslations.locale, bestLocaleSql("product_translations", "product_id", products.id, locale, defaultLocale)),
  );
  if (!join) throw new Error("Uebersetzungs-Join fehlt");
  return join;
}

/** Bedingungen ohne die Facettenfilter (Kategorie, Suche, Empfehlung, Angebote). null = sicher leer. */
async function scopeConditions(db: DbOrTx, q: Pick<ValidListQuery, "categorySlug" | "search" | "featured" | "onSale">, ctx: ListContext): Promise<SQL[] | null> {
  const conditions: SQL[] = [shopVisibleCondition()];
  if (q.categorySlug) {
    const root = [...ctx.visibleCategories.values()].find((c) => c.slug === q.categorySlug);
    if (!root) return null;
    conditions.push(inArray(products.categoryId, withDescendants(root.id, ctx.visibleCategories)));
  }
  if (q.featured !== undefined) conditions.push(eq(products.featured, q.featured));
  if (q.onSale) {
    // Omnibus: nur Produkte mit einer Variante, deren Streichpreis dem belegten 30-Tage-Tiefstpreis entspricht.
    const candidates = await db
      .select({ id: variants.id, productId: variants.productId, priceCents: variants.priceCents, compareAtCents: variants.compareAtCents })
      .from(variants)
      .where(reducedCandidateCondition());
    const reduced = await omnibusReducedVariantIds(candidates, new Date(), db);
    const productIds = [...new Set(candidates.filter((c) => reduced.has(c.id)).map((c) => c.productId))];
    if (productIds.length === 0) return null;
    conditions.push(inArray(products.id, productIds));
  }
  for (const term of searchTerms(q.search)) {
    const pattern = likePattern(term);
    const skuMatch = db
      .select({ one: sql`1` })
      .from(variants)
      .where(and(eq(variants.productId, products.id), eq(variants.active, true), ilike(variants.sku, pattern)));
    const cond = or(
      ilike(productTranslations.name, pattern),
      ilike(productTranslations.description, pattern),
      ilike(products.brand, pattern),
      exists(skuMatch),
      // Volltext mit Wortstamm (z. B. "scarpa" findet "scarpe") in der Sprache der Uebersetzung.
      sql`${TS_DOCUMENT} @@ plainto_tsquery(${TS_CONFIG}, ${term})`,
    );
    if (cond) conditions.push(cond);
  }
  return conditions;
}

/** Facettenfilter (Preis, Verfuegbarkeit, Lieferzeit, Merkmale) - brauchen das Variantenaggregat `vagg`. */
function filterConditions(db: DbOrTx, q: ListingFilters, vagg: ReturnType<typeof variantAggregate>): SQL[] {
  const conditions: SQL[] = [];
  if (q.minPriceCents !== null && q.minPriceCents !== undefined) conditions.push(gte(vagg.minPrice, q.minPriceCents));
  if (q.maxPriceCents !== null && q.maxPriceCents !== undefined) conditions.push(lte(vagg.minPrice, q.maxPriceCents));
  if (q.inStockOnly) conditions.push(eq(vagg.available, true));
  if (q.maxLeadTimeDays !== null && q.maxLeadTimeDays !== undefined) {
    const lead = db.select({ days: suppliers.leadTimeDays }).from(suppliers).where(eq(suppliers.id, products.supplierId));
    conditions.push(sql`coalesce((${lead}), 0) <= ${q.maxLeadTimeDays}`);
  }
  for (const [name, values] of Object.entries(q.options ?? {})) {
    const match = db
      .select({ one: sql`1` })
      .from(variants)
      .where(and(eq(variants.productId, products.id), eq(variants.active, true), inArray(sql<string>`${variants.options} ->> ${name}`, values)));
    conditions.push(exists(match));
  }
  return conditions;
}

function orderFor(q: Pick<ValidListQuery, "sort" | "search">, vagg: ReturnType<typeof variantAggregate>): SQL[] {
  const query = (q.search ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (q.sort === "relevance" && query) {
    const exact = query.toLocaleLowerCase();
    return [
      sql`(case when lower(${productTranslations.name}) = ${exact} then 0 when ${productTranslations.name} ilike ${`${likePattern(query).slice(1)}`} then 1 when ${productTranslations.name} ilike ${likePattern(query)} then 2 else 3 end)`,
      desc(sql`ts_rank(${TS_DOCUMENT}, plainto_tsquery(${TS_CONFIG}, ${query}))`),
      desc(products.createdAt),
      asc(products.id),
    ];
  }
  if (q.sort === "price_asc") return [asc(vagg.minPrice), asc(products.id)];
  if (q.sort === "price_desc") return [desc(vagg.minPrice), asc(products.id)];
  if (q.sort === "name") return [asc(sql`lower(${productTranslations.name})`), asc(products.id)];
  return [desc(products.createdAt), asc(products.id)];
}

type SummaryRow = { id: string; slug: string; brand: string | null; categoryId: string | null; name: string; minPrice: number; available: boolean | null };

/** Bilder und guenstigste Variante zu den Trefferzeilen laden. */
async function toSummaries(db: DbOrTx, rows: SummaryRow[], ctx: ListContext): Promise<CatalogProductSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [imageRows, variantRows] = await Promise.all([
    db.select().from(productImages).where(inArray(productImages.productId, ids)).orderBy(asc(productImages.position), asc(productImages.id)),
    db
      .select()
      .from(variants)
      .where(and(inArray(variants.productId, ids), eq(variants.active, true))),
  ]);
  const firstImage = new Map<string, { url: string; alt: string | null }>();
  for (const img of imageRows) if (!firstImage.has(img.productId)) firstImage.set(img.productId, { url: img.url, alt: img.alt });
  const variantsByProduct = new Map<string, VariantRow[]>();
  for (const v of variantRows) {
    const list = variantsByProduct.get(v.productId) ?? [];
    list.push(v);
    variantsByProduct.set(v.productId, list);
  }
  const cheapByProduct = new Map(rows.map((r) => [r.id, cheapest(variantsByProduct.get(r.id) ?? [])] as const));
  const lowest30 = await lowestPriceLast30Days(
    [...cheapByProduct.values()].filter((v): v is VariantRow => v !== null && v.compareAtCents !== null && v.compareAtCents > v.priceCents).map((v) => v.id),
    new Date(),
    db,
  );
  return rows.map((r) => {
    const cheap = cheapByProduct.get(r.id) ?? null;
    const image = firstImage.get(r.id);
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      brand: r.brand,
      imageUrl: image?.url ?? null,
      imageAlt: image ? (image.alt ?? r.name) : null,
      fromPriceCents: r.minPrice,
      compareAtCents: cheap ? displayableCompareAtCents(cheap, lowest30.get(cheap.id)) : null,
      available: Boolean(r.available),
      categorySlug: r.categoryId ? (ctx.visibleCategories.get(r.categoryId)?.slug ?? null) : null,
    };
  });
}

/** Gemeinsamer Abfragekern: zaehlt und laedt eine Seite. */
async function runListing(
  ctx: ListContext,
  q: ValidListQuery,
  extra: { conditions?: SQL[]; order?: SQL[] } = {},
): Promise<ProductListResult> {
  const { db } = ctx;
  const empty: ProductListResult = { items: [], total: 0, page: q.page, pageSize: q.pageSize };
  const scope = await scopeConditions(db, q, ctx);
  if (!scope) return empty;
  const vagg = variantAggregate(db);
  const join = translationJoin(q.locale, ctx.defaultLocale);
  const where = and(...scope, ...filterConditions(db, q, vagg), ...(extra.conditions ?? []));

  const totalRows = await db
    .select({ n: count() })
    .from(products)
    .innerJoin(productTranslations, join)
    .innerJoin(vagg, eq(vagg.productId, products.id))
    .where(where);
  const total = totalRows[0]?.n ?? 0;
  if (total === 0) return empty;

  const rows = await db
    .select({
      id: products.id,
      slug: products.slug,
      brand: products.brand,
      categoryId: products.categoryId,
      name: productTranslations.name,
      minPrice: vagg.minPrice,
      available: vagg.available,
    })
    .from(products)
    .innerJoin(productTranslations, join)
    .innerJoin(vagg, eq(vagg.productId, products.id))
    .where(where)
    .orderBy(...(extra.order ?? orderFor(q, vagg)))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return { items: await toSummaries(db, rows, ctx), total, page: q.page, pageSize: q.pageSize };
}

/* ------------------------------------------------------------------ */
/* Vertragsfunktionen und Shop-Listen                                  */
/* ------------------------------------------------------------------ */

/**
 * Produktliste (Vertrag CatalogModule.listProducts) mit den zusaetzlichen Shop-Filtern und -Sortierungen.
 * Nur im Shop sichtbare Produkte (siehe visibility.ts).
 */
export async function listProducts(query: ShopListQuery): Promise<ProductListResult> {
  const q = parseInput(listQuerySchema, query);
  return runListing(await listContext(), q);
}

export type SearchResult = ProductListResult & {
  /** Gesuchter Begriff, falls die Treffer zu einer korrigierten Schreibweise gehoeren; sonst null. */
  correctedFrom: string | null;
  /** Tatsaechlich verwendeter Suchbegriff. */
  query: string;
};

/**
 * Suche mit Tippfehler-Toleranz: Ergibt der Begriff nichts, wird er gegen den Wortschatz der sichtbaren
 * Produktnamen und Marken korrigiert und die Suche einmal mit der korrigierten Schreibweise wiederholt.
 */
export async function searchProducts(query: ShopListQuery & { search: string }): Promise<SearchResult> {
  const q = parseInput(listQuerySchema, query);
  const ctx = await listContext();
  const original = (q.search ?? "").replace(/\s+/g, " ").trim();
  const result = await runListing(ctx, q);
  if (result.total > 0 || !original) return { ...result, correctedFrom: null, query: original };

  const terms = searchTerms(original);
  const vocabulary = await loadSearchVocabulary(ctx, q.locale);
  const corrected = suggestCorrection(terms, vocabulary);
  if (!corrected) return { ...result, correctedFrom: null, query: original };
  const correctedQuery = corrected.join(" ");
  const retry = await runListing(ctx, { ...q, search: correctedQuery });
  return retry.total > 0 ? { ...retry, correctedFrom: original, query: correctedQuery } : { ...result, correctedFrom: null, query: original };
}

/** Hoechstzahl der Produkte, deren Namen/Marken den Wortschatz der Korrektur bilden. */
const VOCABULARY_PRODUCT_LIMIT = 5000;

async function loadSearchVocabulary(ctx: ListContext, locale: Locale): Promise<Map<string, number>> {
  const rows = await ctx.db
    .select({ name: productTranslations.name, brand: products.brand })
    .from(products)
    .innerJoin(productTranslations, translationJoin(locale, ctx.defaultLocale))
    .where(shopVisibleCondition())
    .limit(VOCABULARY_PRODUCT_LIMIT);
  return buildVocabulary(rows.flatMap((r) => [r.name, r.brand]));
}

export type ListingFacets = {
  /** Spanne der "ab"-Preise im Umfang (Kategorie/Suche); null ohne Produkte. */
  priceMinCents: number | null;
  priceMaxCents: number | null;
  /** Anzahl sofort lieferbarer Produkte im Umfang. */
  inStockCount: number;
  total: number;
  /** Variantenmerkmale mit mindestens zwei Werten, Werte mit Produktanzahl. */
  options: { name: string; values: { value: string; count: number }[] }[];
  /** Vorkommende Bearbeitungszeiten der Lieferanten (Tage, aufsteigend; ohne Lieferant = 0). */
  leadTimes: number[];
};

/** Hoechstzahl der Varianten, aus denen die Merkmalsfacetten gebildet werden. */
const FACET_VARIANT_LIMIT = 5000;

/** Filtermoeglichkeiten fuer Kategorie bzw. Suche (ohne die gesetzten Facettenfilter selbst). */
export async function getListingFacets(
  query: Pick<ShopListQuery, "locale" | "categorySlug" | "search" | "featured" | "onSale">,
): Promise<ListingFacets> {
  const q = parseInput(listQuerySchema, query);
  const ctx = await listContext();
  const { db } = ctx;
  const empty: ListingFacets = { priceMinCents: null, priceMaxCents: null, inStockCount: 0, total: 0, options: [], leadTimes: [] };
  const scope = await scopeConditions(db, q, ctx);
  if (!scope) return empty;
  const vagg = variantAggregate(db);
  const join = translationJoin(q.locale, ctx.defaultLocale);
  const where = and(...scope);

  const summary = (
    await db
      .select({
        n: count(),
        min: sql<number | null>`min(${vagg.minPrice})`.mapWith((v) => (v === null ? null : Number(v))),
        max: sql<number | null>`max(${vagg.minPrice})`.mapWith((v) => (v === null ? null : Number(v))),
        inStock: sql<number>`count(*) filter (where ${vagg.available})`.mapWith(Number),
      })
      .from(products)
      .innerJoin(productTranslations, join)
      .innerJoin(vagg, eq(vagg.productId, products.id))
      .where(where)
  )[0];
  if (!summary || summary.n === 0) return empty;

  const scoped = db
    .select({ id: products.id })
    .from(products)
    .innerJoin(productTranslations, join)
    .innerJoin(vagg, eq(vagg.productId, products.id))
    .where(where);

  const [optionRows, leadRows] = await Promise.all([
    db
      .select({ productId: variants.productId, options: variants.options })
      .from(variants)
      .where(and(eq(variants.active, true), inArray(variants.productId, scoped)))
      .limit(FACET_VARIANT_LIMIT),
    db
      .selectDistinct({ days: sql<number>`coalesce(${suppliers.leadTimeDays}, 0)`.mapWith(Number) })
      .from(products)
      .leftJoin(suppliers, eq(suppliers.id, products.supplierId))
      .where(inArray(products.id, scoped)),
  ]);

  return {
    priceMinCents: summary.min,
    priceMaxCents: summary.max,
    inStockCount: summary.inStock,
    total: summary.n,
    options: optionFacets(optionRows, q.locale),
    leadTimes: [...new Set(leadRows.map((r) => r.days))].filter((d) => Number.isInteger(d) && d >= 0).sort((a, b) => a - b),
  };
}

/** Merkmalsfacetten aus den Variantenoptionen: je Wert die Zahl der Produkte; Merkmale mit nur einem Wert entfallen. */
export function optionFacets(rows: readonly { productId: string; options: Record<string, string> }[], locale: Locale): ListingFacets["options"] {
  const byName = new Map<string, Map<string, Set<string>>>();
  for (const row of rows) {
    for (const [rawName, rawValue] of Object.entries(row.options ?? {})) {
      if (typeof rawValue !== "string") continue;
      const name = rawName.trim();
      const value = rawValue.trim();
      if (!name || !value || name.length > 60 || value.length > 100) continue;
      const values = byName.get(name) ?? new Map<string, Set<string>>();
      const productsWithValue = values.get(value) ?? new Set<string>();
      productsWithValue.add(row.productId);
      values.set(value, productsWithValue);
      byName.set(name, values);
    }
  }
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  return [...byName.entries()]
    .filter(([, values]) => values.size >= 2)
    .map(([name, values]) => ({
      name,
      values: [...values.entries()]
        .map(([value, ids]) => ({ value, count: ids.size }))
        .sort((a, b) => collator.compare(a.value, b.value))
        .slice(0, 50),
    }))
    .sort((a, b) => collator.compare(a.name, b.name))
    .slice(0, MAX_OPTION_FILTERS);
}

/** Produktkacheln per ID (nur sichtbare), Reihenfolge wie angefragt. Unbekannte/ungueltige IDs fehlen. */
export async function getProductSummariesByIds(ids: readonly string[], locale: Locale): Promise<CatalogProductSummary[]> {
  const wantedLocale = parseInput(localeSchema, locale);
  const wanted = [...new Set(parseInput(idListSchema, ids).filter((id) => z.uuid().safeParse(id).success))];
  if (wanted.length === 0) return [];
  const ctx = await listContext();
  const byId = new Map<string, CatalogProductSummary>();
  for (let start = 0; start < wanted.length; start += MAX_PAGE_SIZE) {
    const chunk = wanted.slice(start, start + MAX_PAGE_SIZE);
    const result = await runListing(ctx, parseInput(listQuerySchema, { locale: wantedLocale, pageSize: MAX_PAGE_SIZE }), {
      conditions: [inArray(products.id, chunk)],
    });
    for (const item of result.items) byId.set(item.id, item);
  }
  return wanted.map((id) => byId.get(id)).filter((item): item is CatalogProductSummary => item !== undefined);
}

/**
 * Verwandte Produkte aus echten Daten: gleiche Kategorie und/oder gleiche Marke, ohne das Produkt selbst.
 * Reihenfolge: Kategorie und Marke gleich, dann gleiche Kategorie, dann gleiche Marke; jeweils neueste zuerst.
 */
export async function listRelatedProducts(productId: string, locale: Locale, limit = 4): Promise<CatalogProductSummary[]> {
  const id = z.uuid().safeParse(productId);
  if (!id.success) return [];
  const wantedLocale = parseInput(localeSchema, locale);
  const size = Math.min(Math.max(Math.trunc(limit), 1), 12);
  const ctx = await listContext();
  const base = (await ctx.db.select({ categoryId: products.categoryId, brand: products.brand }).from(products).where(eq(products.id, id.data)).limit(1))[0];
  if (!base) return [];
  const brand = base.brand?.trim().toLocaleLowerCase() || null;
  const sameCategory = base.categoryId ? eq(products.categoryId, base.categoryId) : null;
  const sameBrand = brand ? sql`lower(trim(${products.brand})) = ${brand}` : null;
  const relation = sameCategory && sameBrand ? or(sameCategory, sameBrand) : (sameCategory ?? sameBrand);
  if (!relation) return [];
  const categoryRank = sameCategory ? sql`(case when ${sameCategory} then 0 else 1 end)` : sql`1`;
  const brandRank = sameBrand ? sql`(case when ${sameBrand} then 0 else 1 end)` : sql`1`;
  const result = await runListing(ctx, parseInput(listQuerySchema, { locale: wantedLocale, pageSize: size }), {
    conditions: [ne(products.id, id.data), relation],
    order: [asc(sql`${categoryRank} + ${brandRank}`), asc(categoryRank), desc(products.createdAt), asc(products.id)],
  });
  return result.items;
}

export async function getProductBySlug(slug: string, locale: Locale): Promise<CatalogProduct | null> {
  const wantedSlug = parseInput(slugSchema, slug);
  const wantedLocale = parseInput(localeSchema, locale);
  const db = await getDb();

  const found = await db
    .select()
    .from(products)
    .where(and(eq(products.slug, wantedSlug), shopVisibleCondition()))
    .limit(1);
  const product = found[0];
  if (!product) return null;

  const defaultLocale = (await getSettings()).shop.defaultLocale;
  const [translationRows, imageRows, variantRows] = await Promise.all([
    db.select().from(productTranslations).where(eq(productTranslations.productId, product.id)),
    db.select().from(productImages).where(eq(productImages.productId, product.id)).orderBy(asc(productImages.position), asc(productImages.id)),
    db
      .select()
      .from(variants)
      .where(and(eq(variants.productId, product.id), eq(variants.active, true)))
      .orderBy(asc(variants.position), asc(variants.createdAt), asc(variants.id)),
  ]);
  const translation = pickTranslation(translationRows, wantedLocale, defaultLocale);
  const cheap = cheapest(variantRows);
  if (!translation || !cheap) return null;

  let categorySlug: string | null = null;
  let categoryName: string | null = null;
  if (product.categoryId) {
    const visible = await loadVisibleCategories(db);
    const category = visible.get(product.categoryId);
    if (category) {
      const names = await db.select().from(categoryTranslations).where(eq(categoryTranslations.categoryId, category.id));
      categorySlug = category.slug;
      categoryName = pickTranslation(names, wantedLocale, defaultLocale)?.name ?? null;
    }
  }

  const lowest30 = await lowestPriceLast30Days(
    variantRows.filter((v) => v.compareAtCents !== null && v.compareAtCents > v.priceCents).map((v) => v.id),
    new Date(),
    db,
  );
  const catalogVariants = variantRows.map((v) => toCatalogVariant(v, lowest30));
  const firstImage = imageRows[0];
  return {
    id: product.id,
    slug: product.slug,
    name: translation.name,
    brand: product.brand,
    imageUrl: firstImage?.url ?? null,
    imageAlt: firstImage ? (firstImage.alt ?? translation.name) : null,
    fromPriceCents: cheap.priceCents,
    compareAtCents: displayableCompareAtCents(cheap, lowest30.get(cheap.id)),
    available: catalogVariants.some((v) => v.available),
    categorySlug,
    description: translation.description,
    seoTitle: translation.seoTitle,
    seoDescription: translation.seoDescription,
    vatClass: product.vatClass,
    images: imageRows.map((i) => ({ url: i.url, alt: i.alt ?? translation.name })),
    variants: catalogVariants,
    categoryName,
  };
}

/** Pflichtangaben nach GPSR und Lieferdaten der Produktseite. Felder ohne Wert sind null (werden nicht angezeigt). */
export type ProductShopDetails = {
  manufacturer: { name: string; address: string | null; email: string | null } | null;
  euResponsible: { name: string; address: string | null; email: string | null } | null;
  /** true nur bei erfasster CE-Kennzeichnung; false/unbekannt werden nicht ausgewiesen. */
  ceMarking: boolean;
  safetyDocUrl: string | null;
  safetyWarnings: string | null;
  careInstructions: string | null;
  /** Bearbeitungszeit des Lieferanten in Tagen; null ohne Lieferant. */
  leadTimeDays: number | null;
};

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function safeHttpsUrl(value: string | null | undefined): string | null {
  const raw = clean(value);
  if (!raw) return null;
  try {
    return new URL(raw).protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

/** GPSR-Angaben, Warn-/Pflegehinweise (Sprache mit Rueckfall) und Bearbeitungszeit eines sichtbaren Produkts. */
export async function getProductShopDetails(productId: string, locale: Locale): Promise<ProductShopDetails | null> {
  const id = z.uuid().safeParse(productId);
  if (!id.success) return null;
  const wantedLocale = parseInput(localeSchema, locale);
  const db = await getDb();
  const row = (
    await db
      .select({ product: products, leadTimeDays: suppliers.leadTimeDays })
      .from(products)
      .leftJoin(suppliers, eq(suppliers.id, products.supplierId))
      .where(and(eq(products.id, id.data), shopVisibleCondition()))
      .limit(1)
  )[0];
  if (!row) return null;
  const p = row.product;
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  const translations = await db.select().from(productTranslations).where(eq(productTranslations.productId, p.id));
  // Warnhinweise je Sprache: zuerst die gewuenschte Sprache, sonst die Standardsprache, sonst irgendeine vorhandene.
  const pickText = (field: "safetyWarnings" | "careInstructions"): string | null => {
    const withText = translations.filter((t) => clean(t[field]) !== null);
    return clean(pickTranslation(withText, wantedLocale, defaultLocale)?.[field]);
  };
  const manufacturerName = clean(p.manufacturerName);
  const euName = clean(p.euResponsibleName);
  return {
    manufacturer: manufacturerName ? { name: manufacturerName, address: clean(p.manufacturerAddress), email: clean(p.manufacturerEmail) } : null,
    euResponsible: euName ? { name: euName, address: clean(p.euResponsibleAddress), email: clean(p.euResponsibleEmail) } : null,
    ceMarking: p.ceMarking === true,
    safetyDocUrl: safeHttpsUrl(p.safetyDocUrl),
    safetyWarnings: pickText("safetyWarnings"),
    careInstructions: pickText("careInstructions"),
    leadTimeDays: p.supplierId && row.leadTimeDays !== null ? Math.max(0, row.leadTimeDays) : null,
  };
}

async function translateCategories(db: DbOrTx, rows: CategoryRow[], locale: Locale): Promise<CatalogCategory[]> {
  if (rows.length === 0) return [];
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  const translations = await db
    .select()
    .from(categoryTranslations)
    .where(
      inArray(
        categoryTranslations.categoryId,
        rows.map((r) => r.id),
      ),
    );
  const byCategory = new Map<string, (typeof translations)[number][]>();
  for (const t of translations) {
    const list = byCategory.get(t.categoryId) ?? [];
    list.push(t);
    byCategory.set(t.categoryId, list);
  }
  const result: CatalogCategory[] = [];
  for (const row of rows) {
    const translation = pickTranslation(byCategory.get(row.id) ?? [], locale, defaultLocale);
    // Ohne jede Uebersetzung gibt es keinen anzeigbaren Namen: Kategorie bleibt im Shop unsichtbar.
    if (!translation) continue;
    result.push({
      id: row.id,
      slug: row.slug,
      name: translation.name,
      description: translation.description,
      imageUrl: row.imageUrl,
      parentId: row.parentId,
    });
  }
  return result;
}

/** Aktive Kategorien, sortiert nach Position und Name. */
export async function listCategories(locale: Locale): Promise<CatalogCategory[]> {
  const wantedLocale = parseInput(localeSchema, locale);
  const db = await getDb();
  const visible = await loadVisibleCategories(db);
  const rows = [...visible.values()];
  const translated = await translateCategories(db, rows, wantedLocale);
  const position = new Map(rows.map((r) => [r.id, r.position]));
  return translated.sort(
    (a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0) || a.name.localeCompare(b.name, wantedLocale) || a.id.localeCompare(b.id),
  );
}

export async function getCategoryBySlug(slug: string, locale: Locale): Promise<CatalogCategory | null> {
  const wantedSlug = parseInput(slugSchema, slug);
  const wantedLocale = parseInput(localeSchema, locale);
  const db = await getDb();
  const visible = await loadVisibleCategories(db);
  const row = [...visible.values()].find((c) => c.slug === wantedSlug);
  if (!row) return null;
  const translated = await translateCategories(db, [row], wantedLocale);
  return translated[0] ?? null;
}

/** Variante samt Produktdaten in der gewuenschten Sprache - fuer Warenkorb, Merkliste und "zuletzt angesehen". */
export type CatalogVariantDetail = CatalogVariant & {
  productId: string;
  productSlug: string;
  productName: string;
  brand: string | null;
  vatClass: CatalogProduct["vatClass"];
  imageUrl: string | null;
  imageAlt: string | null;
};

/**
 * Laedt Varianten per ID (hoechstens 200). Nur aktive Varianten im Shop sichtbarer Produkte; unbekannte,
 * inaktive oder ungueltige IDs fehlen im Ergebnis. Reihenfolge wie angefragt.
 */
export async function getVariantsByIds(ids: readonly string[], locale: Locale): Promise<CatalogVariantDetail[]> {
  const wantedLocale = parseInput(localeSchema, locale);
  const wanted = [...new Set(parseInput(idListSchema, ids).filter((id) => z.uuid().safeParse(id).success))];
  if (wanted.length === 0) return [];
  const db = await getDb();
  const rows = await db
    .select({ variant: variants, product: products })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(inArray(variants.id, wanted), eq(variants.active, true), shopVisibleCondition()));
  if (rows.length === 0) return [];
  const productIds = [...new Set(rows.map((r) => r.product.id))];
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  const translationRows = await db.select().from(productTranslations).where(inArray(productTranslations.productId, productIds));
  const imageRows = await db
    .select()
    .from(productImages)
    .where(inArray(productImages.productId, productIds))
    .orderBy(asc(productImages.position), asc(productImages.id));
  const lowest30 = await lowestPriceLast30Days(
    rows.filter((r) => r.variant.compareAtCents !== null && r.variant.compareAtCents > r.variant.priceCents).map((r) => r.variant.id),
    new Date(),
    db,
  );
  const byId = new Map<string, CatalogVariantDetail>();
  for (const { variant, product } of rows) {
    if (!isShopVisible(product)) continue;
    const translation = pickTranslation(
      translationRows.filter((t) => t.productId === product.id),
      wantedLocale,
      defaultLocale,
    );
    if (!translation) continue;
    const image = imageRows.find((i) => i.productId === product.id);
    byId.set(variant.id, {
      ...toCatalogVariant(variant, lowest30),
      productId: product.id,
      productSlug: product.slug,
      productName: translation.name,
      brand: product.brand,
      vatClass: product.vatClass,
      imageUrl: image?.url ?? null,
      imageAlt: image ? (image.alt ?? translation.name) : null,
    });
  }
  return wanted.map((id) => byId.get(id)).filter((v): v is CatalogVariantDetail => v !== undefined);
}

/** Bestellstatus, deren Bestellungen als bezahlt gelten (Bestseller zaehlen nur echte, nicht stornierte Verkaeufe). */
export const BESTSELLER_ORDER_STATUSES = ["paid", "processing", "shipped", "delivered", "partially_refunded"] as const;
export const BESTSELLER_WINDOW_DAYS = 90;

/**
 * Bestseller ausschliesslich aus bezahlten Bestellungen der letzten 90 Tage (Summe der verkauften Stueck je
 * Produkt). Ohne Verkaeufe ist die Liste leer - es wird nichts aufgefuellt oder geschaetzt.
 */
export async function listBestsellers(input: { locale: Locale; limit?: number; now?: Date }): Promise<(CatalogProductSummary & { unitsSold: number })[]> {
  const wantedLocale = parseInput(localeSchema, input.locale);
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 12), 1), MAX_PAGE_SIZE);
  const since = new Date((input.now ?? new Date()).getTime() - BESTSELLER_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const db = await getDb();
  // Bewusst ueber die Tabellen (das Bestellmodul bietet keine Verkaufsstatistik); nutzt orders_paid_at_idx.
  const sold = await db
    .select({
      productId: orderItems.productId,
      units: sql<number>`sum(${orderItems.quantity})`.mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(
        isNotNull(orders.paidAt),
        gte(orders.paidAt, since),
        inArray(orders.status, [...BESTSELLER_ORDER_STATUSES]),
        isNotNull(orderItems.productId),
      ),
    )
    .groupBy(orderItems.productId)
    .orderBy(desc(sql`sum(${orderItems.quantity})`), asc(orderItems.productId))
    // Etwas mehr laden: inzwischen ausgeblendete Produkte fallen beim Laden der Kacheln heraus.
    .limit(Math.min(limit * 3, 200));
  const units = new Map<string, number>();
  for (const row of sold) if (row.productId && row.units > 0) units.set(row.productId, row.units);
  if (units.size === 0) return [];
  const summaries = await getProductSummariesByIds([...units.keys()], wantedLocale);
  return summaries.slice(0, limit).map((summary) => ({ ...summary, unitsSold: units.get(summary.id) ?? 0 }));
}
