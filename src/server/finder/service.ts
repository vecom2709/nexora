import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import {
  categories,
  categoryTranslations,
  orderItems,
  orders,
  productCandidates,
  productImages,
  productTranslations,
  products,
  suppliers,
  variants,
} from "@/db/schema";
import { isEuCountry } from "@/lib/countries";
import { DomainError, type CandidateListItem, type CandidateStatus, type Paginated } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { scoreCandidate, type ScoreInput } from "./score";

/* ------------------------------------------------------------------ */
/* Kandidaten aus Lieferantenfeeds                                     */
/* ------------------------------------------------------------------ */

const httpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "https:" && u.username === "" && u.password === "";
    } catch {
      return false;
    }
  });

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === null || v === undefined || v === "" ? null : v));
const optInt = (min: number, max: number) => z.number().int().min(min).max(max).nullish().transform((v) => v ?? null);

/**
 * Eine Feed-Zeile, die (noch) kein Shop-Artikel ist. Kompatibel mit FeedItem aus src/server/suppliers;
 * zusaetzliche Angaben (Versand, Lieferzeit, Lager, UVP, Hersteller) nur, wenn der Feed sie liefert.
 */
export const candidateFeedRowSchema = z.object({
  supplierSku: z.string().trim().min(1).max(100),
  name: optText(500),
  description: optText(50_000),
  /** Einkaufspreis netto in Lieferantenwaehrung (Cent). */
  costCents: optInt(0, 100_000_000),
  shippingCents: optInt(0, 10_000_000),
  stock: optInt(0, 10_000_000),
  ean: optText(32),
  imageUrl: optText(2048),
  imageUrls: z.array(z.string()).max(50).nullish(),
  weightGrams: optInt(0, 1_000_000),
  brand: optText(120),
  category: optText(300),
  deliveryDaysMin: optInt(0, 365),
  deliveryDaysMax: optInt(0, 365),
  warehouseCountry: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .nullish()
    .catch(null)
    .transform((v) => v ?? null),
  imageRights: z.enum(["unknown", "supplier_licensed", "own"]).nullish(),
  /** Unverbindliche Preisempfehlung des Lieferanten (netto, Lieferantenwaehrung), falls im Feed. */
  retailPriceCents: optInt(1, 100_000_000),
  manufacturerName: optText(200),
  manufacturerAddress: optText(1000),
  manufacturerEmail: optText(254),
  safetyInfo: optText(10_000),
  raw: z.record(z.string(), z.unknown()).nullish(),
});
export type CandidateFeedRow = z.input<typeof candidateFeedRowSchema>;

type CandidateRaw = {
  source: Record<string, unknown> | null;
  description: string | null;
  weightGrams: number | null;
  retailPriceCents: number | null;
  manufacturerName: string | null;
  manufacturerAddress: string | null;
  manufacturerEmail: string | null;
  safetyInfo: string | null;
};

function rawOf(value: Record<string, unknown> | null): Partial<CandidateRaw> {
  return (value ?? {}) as Partial<CandidateRaw>;
}

const UPSERT_CHUNK = 200;

/**
 * Erfasst nicht importierte Feed-Artikel als Kandidaten (idempotent je Lieferant + Artikelnummer).
 * Status (z. B. verworfen) bleibt beim erneuten Einlesen erhalten; Daten und lastSeenAt werden aktualisiert.
 * Zeilen, die bereits als Variante dieses Lieferanten im Katalog stehen, werden uebersprungen.
 * Mit tx laeuft alles in der Transaktion des Aufrufers (nur dieses tx wird verwendet).
 * Reiht danach finder.rescore fuer den Lieferanten ein.
 */
export async function upsertCandidatesFromFeed(
  supplierId: string,
  rows: readonly CandidateFeedRow[],
  opts?: { tx?: DbOrTx; now?: Date },
): Promise<{ inserted: number; updated: number; skipped: number; errors: string[] }> {
  const sid = z.uuid().parse(supplierId);
  const db = opts?.tx ?? (await getDb());
  const now = opts?.now ?? new Date();
  const supplier = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, sid)).limit(1);
  if (supplier.length === 0) throw new DomainError("supplier_not_found", `Lieferant ${sid} nicht gefunden`, { supplierId: sid });

  const existingVariantSkus = new Set(
    (
      await db
        .select({ sku: variants.supplierSku })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .where(and(eq(products.supplierId, sid), isNotNull(variants.supplierSku)))
    ).map((r) => r.sku),
  );

  const errors: string[] = [];
  let skipped = 0;
  const values: (typeof productCandidates.$inferInsert)[] = [];
  const seen = new Set<string>();
  rows.forEach((input, index) => {
    const parsed = candidateFeedRowSchema.safeParse(input);
    if (!parsed.success) {
      skipped++;
      if (errors.length < 50) errors.push(`Zeile ${index + 1}: ungueltige Daten`);
      return;
    }
    const row = parsed.data;
    if (!row.name) {
      skipped++;
      if (errors.length < 50) errors.push(`Zeile ${index + 1}: Bezeichnung fehlt`);
      return;
    }
    if (existingVariantSkus.has(row.supplierSku) || seen.has(row.supplierSku)) {
      skipped++;
      return;
    }
    seen.add(row.supplierSku);
    const urls = [...(row.imageUrl ? [row.imageUrl] : []), ...(row.imageUrls ?? [])].filter((u) => httpsUrl.safeParse(u).success);
    const raw: CandidateRaw = {
      source: row.raw ?? null,
      description: row.description,
      weightGrams: row.weightGrams,
      retailPriceCents: row.retailPriceCents,
      manufacturerName: row.manufacturerName,
      manufacturerAddress: row.manufacturerAddress,
      manufacturerEmail: row.manufacturerEmail,
      safetyInfo: row.safetyInfo,
    };
    const minDays = row.deliveryDaysMin;
    const maxDays = row.deliveryDaysMax !== null && minDays !== null && row.deliveryDaysMax < minDays ? minDays : row.deliveryDaysMax;
    values.push({
      supplierId: sid,
      supplierSku: row.supplierSku,
      title: row.name.slice(0, 500),
      brand: row.brand,
      ean: row.ean,
      categoryHint: row.category,
      costCents: row.costCents,
      shippingCents: row.shippingCents,
      stock: row.stock,
      deliveryDaysMin: minDays,
      deliveryDaysMax: maxDays,
      warehouseCountry: row.warehouseCountry,
      imageUrls: [...new Set(urls)].slice(0, 20),
      imageRights: row.imageRights ?? "unknown",
      raw,
      firstSeenAt: now,
      lastSeenAt: now,
    });
  });

  let inserted = 0;
  let updated = 0;
  for (let i = 0; i < values.length; i += UPSERT_CHUNK) {
    const chunk = values.slice(i, i + UPSERT_CHUNK);
    const result = await db
      .insert(productCandidates)
      .values(chunk)
      .onConflictDoUpdate({
        target: [productCandidates.supplierId, productCandidates.supplierSku],
        set: {
          title: sql`excluded.title`,
          brand: sql`excluded.brand`,
          ean: sql`excluded.ean`,
          categoryHint: sql`excluded.category_hint`,
          costCents: sql`excluded.cost_cents`,
          shippingCents: sql`excluded.shipping_cents`,
          stock: sql`excluded.stock`,
          deliveryDaysMin: sql`excluded.delivery_days_min`,
          deliveryDaysMax: sql`excluded.delivery_days_max`,
          warehouseCountry: sql`excluded.warehouse_country`,
          imageUrls: sql`excluded.image_urls`,
          raw: sql`excluded.raw`,
          lastSeenAt: sql`excluded.last_seen_at`,
          updatedAt: now,
        },
      })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    for (const r of result) {
      if (r.inserted) inserted++;
      else updated++;
    }
  }

  if (values.length > 0) {
    const { enqueueJob } = await import("@/server/jobs");
    await enqueueJob("finder.rescore", { supplierId: sid }, { tx: opts?.tx, dedupeKey: `finder.rescore:${sid}:${now.toISOString().slice(0, 16)}` });
  }
  return { inserted, updated, skipped, errors };
}

/* ------------------------------------------------------------------ */
/* Liste                                                               */
/* ------------------------------------------------------------------ */

const listSchema = z.object({
  status: z.enum(["new", "shortlisted", "rejected", "imported"]).optional(),
  supplierId: z.uuid().optional(),
  minScore: z.number().int().min(0).max(100).optional(),
  search: z.string().trim().max(200).optional(),
  sort: z.enum(["score", "newest", "cost"]).default("score"),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

function toItem(row: typeof productCandidates.$inferSelect, supplierName: string): CandidateListItem {
  return {
    id: row.id,
    supplierId: row.supplierId,
    supplierName,
    supplierSku: row.supplierSku,
    title: row.title,
    categoryHint: row.categoryHint,
    costCents: row.costCents,
    shippingCents: row.shippingCents,
    stock: row.stock,
    deliveryDaysMin: row.deliveryDaysMin,
    deliveryDaysMax: row.deliveryDaysMax,
    warehouseCountry: row.warehouseCountry,
    imageUrls: row.imageUrls,
    imageRights: row.imageRights,
    score: row.score,
    scoreBreakdown: row.scoreBreakdown,
    unknownFactors: row.unknownFactors,
    status: row.status,
    importedProductId: row.importedProductId,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
  };
}

export async function listCandidates(query?: z.input<typeof listSchema>): Promise<Paginated<CandidateListItem>> {
  const q = listSchema.parse(query ?? {});
  const conditions: SQL[] = [];
  if (q.status) conditions.push(eq(productCandidates.status, q.status));
  if (q.supplierId) conditions.push(eq(productCandidates.supplierId, q.supplierId));
  if (q.minScore !== undefined) conditions.push(gte(productCandidates.score, q.minScore));
  if (q.search) {
    const pattern = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(
      ilike(productCandidates.title, pattern),
      ilike(productCandidates.supplierSku, pattern),
      ilike(productCandidates.brand, pattern),
      ilike(productCandidates.ean, pattern),
    );
    if (match) conditions.push(match);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const order =
    q.sort === "newest"
      ? [desc(productCandidates.firstSeenAt), asc(productCandidates.id)]
      : q.sort === "cost"
        ? [sql`${productCandidates.costCents} asc nulls last`, asc(productCandidates.id)]
        : [sql`${productCandidates.score} desc nulls last`, desc(productCandidates.lastSeenAt), asc(productCandidates.id)];
  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(productCandidates).where(where);
  const rows = await db
    .select({ candidate: productCandidates, supplierName: suppliers.name })
    .from(productCandidates)
    .innerJoin(suppliers, eq(suppliers.id, productCandidates.supplierId))
    .where(where)
    .orderBy(...order)
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return { items: rows.map((r) => toItem(r.candidate, r.supplierName)), total: totalRow?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getCandidate(candidateId: string): Promise<(CandidateListItem & { brand: string | null; ean: string | null; description: string | null; retailPriceCents: number | null }) | null> {
  const id = z.uuid().safeParse(candidateId);
  if (!id.success) return null;
  const db = await getDb();
  const rows = await db
    .select({ candidate: productCandidates, supplierName: suppliers.name })
    .from(productCandidates)
    .innerJoin(suppliers, eq(suppliers.id, productCandidates.supplierId))
    .where(eq(productCandidates.id, id.data))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const raw = rawOf(row.candidate.raw);
  return {
    ...toItem(row.candidate, row.supplierName),
    brand: row.candidate.brand,
    ean: row.candidate.ean,
    description: raw.description ?? null,
    retailPriceCents: raw.retailPriceCents ?? null,
  };
}

/** Vormerken, verwerfen oder zuruecksetzen. Uebernommene Kandidaten bleiben unveraenderlich. */
export async function setCandidateStatus(candidateId: string, status: Exclude<CandidateStatus, "imported">): Promise<{ from: CandidateStatus; to: CandidateStatus }> {
  const id = z.uuid().parse(candidateId);
  const next = z.enum(["new", "shortlisted", "rejected"]).parse(status);
  const db = await getDb();
  const rows = await db.select({ status: productCandidates.status }).from(productCandidates).where(eq(productCandidates.id, id)).limit(1);
  const current = rows[0];
  if (!current) throw new DomainError("candidate_not_found", `Kandidat ${id} nicht gefunden`, { candidateId: id });
  if (current.status === "imported") throw new DomainError("candidate_already_imported", "Der Kandidat wurde bereits als Produkt uebernommen", { candidateId: id });
  await db.update(productCandidates).set({ status: next, updatedAt: new Date() }).where(eq(productCandidates.id, id));
  return { from: current.status, to: next };
}

/* ------------------------------------------------------------------ */
/* Bewertung                                                           */
/* ------------------------------------------------------------------ */

type CategoryIndex = Map<string, string>;

async function loadCategoryIndex(db: DbOrTx): Promise<CategoryIndex> {
  const index: CategoryIndex = new Map();
  const cats = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
  for (const c of cats) index.set(c.slug.toLowerCase(), c.id);
  const names = await db.select({ id: categoryTranslations.categoryId, name: categoryTranslations.name }).from(categoryTranslations);
  for (const n of names) {
    const key = n.name.trim().toLowerCase();
    if (!index.has(key)) index.set(key, n.id);
  }
  return index;
}

function slugLike(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Kategorie-Hinweis des Feeds ("Casa > Cucina > Coltelli") auf eine Shop-Kategorie abbilden; letzte Ebene zuerst. */
export function resolveCategoryHint(index: CategoryIndex, hint: string | null): string | null {
  if (!hint) return null;
  const levels = hint
    .split(/[>/|]/)
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .reverse();
  for (const level of levels) {
    const found = index.get(level.toLowerCase()) ?? index.get(slugLike(level));
    if (found) return found;
  }
  return null;
}

type CategoryStats = Map<string, { units: number; avgNetCents: number | null }>;

/** Eigene Verkaufsdaten je Kategorie (bezahlte, nicht stornierte Bestellungen der letzten 90 Tage). */
async function loadCategoryStats(db: DbOrTx, now: Date): Promise<CategoryStats> {
  const since = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({
      categoryId: products.categoryId,
      units: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`.mapWith(Number),
      net: sql<number>`coalesce(sum(${orderItems.netCents}), 0)`.mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(products, eq(products.id, orderItems.productId))
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, since), ne(orders.status, "cancelled"), isNotNull(products.categoryId)))
    .groupBy(products.categoryId);
  const stats: CategoryStats = new Map();
  for (const r of rows) if (r.categoryId) stats.set(r.categoryId, { units: r.units, avgNetCents: r.units > 0 ? Math.round(r.net / r.units) : null });
  return stats;
}

export async function rescoreCandidates(opts?: { supplierId?: string; candidateIds?: string[] }): Promise<{ scored: number; skipped: number }> {
  const db = await getDb();
  const now = new Date();
  const conditions: SQL[] = [ne(productCandidates.status, "imported")];
  if (opts?.supplierId && z.uuid().safeParse(opts.supplierId).success) conditions.push(eq(productCandidates.supplierId, opts.supplierId));
  const ids = opts?.candidateIds?.filter((id) => z.uuid().safeParse(id).success);
  if (ids && ids.length > 0) conditions.push(inArray(productCandidates.id, ids));
  const rows = await db
    .select()
    .from(productCandidates)
    .where(and(...conditions));
  if (rows.length === 0) return { scored: 0, skipped: 0 };

  const pricing = await import("@/server/pricing");
  const [inputs, categoryIndex, stats] = await Promise.all([pricing.getPricingInputs(db), loadCategoryIndex(db), loadCategoryStats(db, now)]);

  let scored = 0;
  let skipped = 0;
  for (const row of rows) {
    const terms = inputs.supplierTerms[row.supplierId];
    const code = terms?.currency ?? "EUR";
    const rate = code === "EUR" ? null : (inputs.exchangeRates[code] ?? null);
    const toEur = (v: number | null): number | null => (v === null ? null : code === "EUR" ? v : rate ? pricing.convertToEurCents(v, rate.rateMicros) : null);
    const raw = rawOf(row.raw);
    const categoryId = resolveCategoryHint(categoryIndex, row.categoryHint);
    const stat = categoryId ? stats.get(categoryId) : undefined;
    const cost = toEur(row.costCents);
    const shipping = toEur(row.shippingCents ?? terms?.shippingCents ?? null);
    const retail = toEur(raw.retailPriceCents ?? null);
    const referencePriceCents = retail ?? stat?.avgNetCents ?? null;
    const input: ScoreInput = {
      landedCostCents: cost !== null && shipping !== null ? cost + shipping : null,
      referencePriceCents,
      referenceSource: retail !== null ? "supplier_rrp" : stat?.avgNetCents ? "category_sales" : null,
      deliveryDaysMin: row.deliveryDaysMin,
      deliveryDaysMax: row.deliveryDaysMax,
      warehouseCountry: row.warehouseCountry,
      warehouseInEu: row.warehouseCountry ? isEuCountry(row.warehouseCountry) : null,
      stock: row.stock,
      imageCount: row.imageUrls.length,
      imageRights: row.imageRights,
      data: {
        brand: Boolean(row.brand),
        ean: Boolean(row.ean),
        manufacturerName: Boolean(raw.manufacturerName),
        manufacturerContact: Boolean(raw.manufacturerAddress && raw.manufacturerEmail),
        safetyInfo: Boolean(raw.safetyInfo),
      },
      categoryUnitsSold90d: categoryId ? (stat?.units ?? 0) : null,
    };
    const result = scoreCandidate(input);
    await db
      .update(productCandidates)
      .set({ score: result.score, scoreBreakdown: result.breakdown, unknownFactors: result.breakdown.unknown, scoredAt: now, updatedAt: now })
      .where(eq(productCandidates.id, row.id));
    if (result.score === null) skipped++;
    else scored++;
  }
  return { scored, skipped };
}

/* ------------------------------------------------------------------ */
/* Uebernahme als Produktentwurf                                       */
/* ------------------------------------------------------------------ */

function shopSku(supplierCode: string, supplierSku: string): string {
  const clean = (s: string) =>
    s
      .toUpperCase()
      .replace(/[^A-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return `${clean(supplierCode)}-${clean(supplierSku)}`.slice(0, 64);
}

/**
 * Legt aus dem Kandidaten einen Produktentwurf an (status draft, approvalState none): Name und Beschreibung aus
 * den Lieferantendaten in der Standardsprache (keine maschinellen Texte), Bilder, eine Variante mit Einkaufspreis
 * und - falls die Preisregeln es erlauben - empfohlenem Verkaufspreis (sonst 0 = noch kein Preis).
 * Anschliessend laeuft die Compliance-Pruefung.
 */
export async function importCandidate(candidateId: string, opts: { actorId: string; categoryId?: string | null }): Promise<{ productId: string }> {
  const id = z.uuid().safeParse(candidateId);
  if (!id.success) throw new DomainError("candidate_not_found", `Kandidat ${candidateId} nicht gefunden`, { candidateId });
  const db = await getDb();
  const found = await db
    .select({ candidate: productCandidates, supplierCode: suppliers.code })
    .from(productCandidates)
    .innerJoin(suppliers, eq(suppliers.id, productCandidates.supplierId))
    .where(eq(productCandidates.id, id.data))
    .limit(1);
  const row = found[0];
  if (!row) throw new DomainError("candidate_not_found", `Kandidat ${candidateId} nicht gefunden`, { candidateId });
  const candidate = row.candidate;
  if (candidate.status === "imported" || candidate.importedProductId) {
    throw new DomainError("candidate_already_imported", "Der Kandidat wurde bereits als Produkt uebernommen", { candidateId, productId: candidate.importedProductId });
  }
  if (candidate.status === "rejected") {
    throw new DomainError("candidate_not_importable", "Verworfene Kandidaten zuerst zuruecksetzen", { candidateId, reason: "rejected" });
  }
  if (candidate.title.trim() === "") throw new DomainError("candidate_not_importable", "Bezeichnung fehlt", { candidateId, reason: "title_missing" });

  const settings = await getSettings();
  const defaultLocale = settings.shop.defaultLocale;
  let categoryId = opts.categoryId ?? null;
  if (categoryId) {
    const cat = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (cat.length === 0) throw new DomainError("category_not_found", `Kategorie ${categoryId} nicht gefunden`, { categoryId });
  } else {
    categoryId = resolveCategoryHint(await loadCategoryIndex(db), candidate.categoryHint);
  }

  const pricing = await import("@/server/pricing");
  const recommendation = await pricing.recommendPriceForDraft({
    categoryId,
    supplierId: candidate.supplierId,
    costCents: candidate.costCents,
    shippingCents: candidate.shippingCents,
  });

  const raw = rawOf(candidate.raw);
  const baseSlug = slugLike(candidate.title).slice(0, 70) || "prodotto";
  const sku = shopSku(row.supplierCode, candidate.supplierSku);

  const productId = await db.transaction(async (tx) => {
    // Erst den Kandidaten sperren: verhindert doppelte Uebernahme bei parallelen Klicks.
    const claimed = await tx
      .update(productCandidates)
      .set({ status: "imported", updatedAt: new Date() })
      .where(and(eq(productCandidates.id, candidate.id), ne(productCandidates.status, "imported")))
      .returning({ id: productCandidates.id });
    if (claimed.length === 0) throw new DomainError("candidate_already_imported", "Der Kandidat wurde bereits als Produkt uebernommen", { candidateId });

    const skuTaken = await tx.select({ id: variants.id }).from(variants).where(eq(variants.sku, sku)).limit(1);
    const finalSku = skuTaken.length > 0 ? `${sku.slice(0, 55)}-${randomUUID().slice(0, 8).toUpperCase()}` : sku;
    const slugTaken = await tx.select({ id: products.id }).from(products).where(eq(products.slug, baseSlug)).limit(1);
    const slug = slugTaken.length > 0 ? `${baseSlug}-${randomUUID().slice(0, 8)}` : baseSlug;

    const [product] = await tx
      .insert(products)
      .values({
        slug,
        status: "draft",
        approvalState: "none",
        categoryId,
        supplierId: candidate.supplierId,
        brand: candidate.brand,
        manufacturerName: raw.manufacturerName ?? null,
        manufacturerAddress: raw.manufacturerAddress ?? null,
        manufacturerEmail: raw.manufacturerEmail ?? null,
        opportunityScore: candidate.score,
        opportunityBreakdown: candidate.scoreBreakdown,
      })
      .returning({ id: products.id });
    if (!product) throw new Error("Produktentwurf konnte nicht angelegt werden");
    await tx.insert(productTranslations).values({
      productId: product.id,
      locale: defaultLocale,
      name: candidate.title.slice(0, 200),
      description: raw.description ?? "",
    });
    if (candidate.imageUrls.length > 0) {
      await tx.insert(productImages).values(candidate.imageUrls.map((url, position) => ({ productId: product.id, url, alt: candidate.title.slice(0, 300), position })));
    }
    await tx.insert(variants).values({
      productId: product.id,
      sku: finalSku,
      priceCents: recommendation.recommendedPriceCents ?? 0,
      costCents: candidate.costCents ?? 0,
      stock: candidate.stock ?? 0,
      supplierSku: candidate.supplierSku,
      ean: candidate.ean,
      weightGrams: raw.weightGrams ?? 0,
    });
    await tx.update(productCandidates).set({ importedProductId: product.id }).where(eq(productCandidates.id, candidate.id));
    return product.id;
  });

  const compliance = await import("@/server/compliance");
  await compliance.checkProduct(productId);
  return { productId };
}
