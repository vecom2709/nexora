import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx, type Tx } from "@/db";
import {
  categories,
  categoryTranslations,
  orderItems,
  orders,
  productImages,
  productTranslations,
  products,
  purchaseOrderItems,
  purchaseOrders,
  supplierSyncRuns,
  suppliers,
  variants,
  type FeedMapping,
} from "@/db/schema";
import type { Locale } from "@/lib/countries";
import { recordPriceChange } from "@/server/catalog/price-history";
import { DomainError } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { getVatRate } from "@/server/tax";
import { resolveCatalogAdapter } from "../adapters";
import type { CatalogResult, FeedItem, FeedRowResult, SupplierRow } from "../adapters/types";
import { fetchFeedText, FEED_MAX_BYTES } from "../net/safe-fetch";
import { authHeadersFromCredentials, decryptCredentials, errorMessage, loadSupplier, parseInput, uuidSchema } from "../shared";
import { mapParsedFeed, parseFeedText, type FeedFormat } from "./parse";
import { computeSalePriceCents } from "./pricing";

const BATCH_SIZE = 200;
const MAX_ERRORS = 50;
/** Ein "running"-Lauf, der aelter ist, gilt als abgebrochen und blockiert keinen neuen Lauf. */
const RUNNING_STALE_MS = 30 * 60_000;

export type SyncStats = { read: number; updated: number; created: number; skipped: number; deactivated: number; errors: string[] };

const column = z.string().trim().min(1).max(200).optional();

export const feedMappingSchema = z.object({
  delimiter: z.string().min(1).max(3).optional(),
  itemPath: z.string().trim().max(300).optional(),
  fields: z.object({
    supplierSku: z.string().trim().min(1).max(200),
    name: column,
    description: column,
    costCents: column,
    costDecimal: column,
    stock: column,
    ean: column,
    imageUrl: column,
    weightGrams: column,
    brand: column,
    category: column,
  }),
  markupBp: z.number().int().min(0).max(100_000).optional(),
  createMissing: z.boolean().optional(),
});

/** Sammelt hoechstens 50 Meldungen; der letzte Eintrag nennt die Zahl der nicht aufgefuehrten Fehler. */
class ErrorLog {
  private readonly items: string[] = [];
  private overflow = 0;
  add(message: string): void {
    if (this.items.length < MAX_ERRORS - 1) this.items.push(message.length > 300 ? `${message.slice(0, 297)}...` : message);
    else this.overflow++;
  }
  toArray(): string[] {
    return this.overflow > 0 ? [...this.items, `... und ${this.overflow} weitere Fehler`] : [...this.items];
  }
}

type VariantRef = { id: string; stock: number; costCents: number; priceCents: number };

/** Feed-Artikel fuer upsertCandidatesFromFeed (Product Finder); FeedItem ist direkt kompatibel. */
type FinderCandidateRow = FeedItem & { raw: Record<string, string> };

type PricingContext = {
  markupBp: number | null;
  createMissing: boolean;
  pricesIncludeVat: boolean;
  vatRateBp: number;
  defaultLocale: Locale;
};

function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Shop-SKU fuer neu angelegte Artikel: <Lieferantencode>-<Lieferanten-SKU>, bereinigt. */
export function buildShopSku(supplierCode: string, supplierSku: string): string {
  const clean = (s: string) =>
    s
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return `${clean(supplierCode)}-${clean(supplierSku)}`.slice(0, 96);
}

async function loadCategoryIndex(db: DbOrTx): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  const cats = await db.select({ id: categories.id, slug: categories.slug }).from(categories);
  for (const c of cats) index.set(c.slug.toLowerCase(), c.id);
  const names = await db.select({ id: categoryTranslations.categoryId, name: categoryTranslations.name }).from(categoryTranslations);
  for (const n of names) {
    const key = n.name.trim().toLowerCase();
    if (!index.has(key)) index.set(key, n.id);
  }
  return index;
}

function resolveCategory(index: Map<string, string>, value: string | null): string | null {
  if (!value) return null;
  // Bei Pfaden wie "Haus > Kueche > Messer" zaehlt die letzte Ebene.
  const leaf = value.split(/[>/|]/).map((s) => s.trim()).filter((s) => s !== "").pop() ?? value.trim();
  return index.get(leaf.toLowerCase()) ?? index.get(slugify(leaf)) ?? null;
}

/** Legt einen fehlenden Artikel als Entwurf an: Produkt, Uebersetzung in Standardsprache, Bild, Variante. */
async function createDraftProduct(
  tx: DbOrTx,
  supplier: SupplierRow,
  item: FeedItem,
  ctx: PricingContext,
  categoryIndex: Map<string, string>,
): Promise<void> {
  if (!item.name) throw new Error("Artikel nicht angelegt: Bezeichnung fehlt");
  if (item.costCents === null || item.costCents <= 0) throw new Error("Artikel nicht angelegt: Einkaufspreis fehlt");
  const priceCents = computeSalePriceCents({
    costCents: item.costCents,
    markupBp: ctx.markupBp ?? 0,
    pricesIncludeVat: ctx.pricesIncludeVat,
    vatRateBp: ctx.vatRateBp,
  });
  const sku = buildShopSku(supplier.code, item.supplierSku);
  const [skuTaken] = await tx.select({ id: variants.id }).from(variants).where(eq(variants.sku, sku)).limit(1);
  if (skuTaken) throw new Error(`Artikel nicht angelegt: Artikelnummer ${sku} ist bereits vergeben`);

  const base = [slugify(item.name).slice(0, 80), slugify(item.supplierSku).slice(0, 40)].filter((s) => s !== "").join("-") || slugify(sku);
  let slug = base;
  const [slugTaken] = await tx.select({ id: products.id }).from(products).where(eq(products.slug, slug)).limit(1);
  if (slugTaken) slug = `${base}-${randomUUID().slice(0, 8)}`;

  const [product] = await tx
    .insert(products)
    .values({
      slug,
      status: "draft",
      supplierId: supplier.id,
      brand: item.brand,
      categoryId: resolveCategory(categoryIndex, item.category),
    })
    .returning({ id: products.id });
  if (!product) throw new Error("Artikel nicht angelegt: Produkt konnte nicht gespeichert werden");
  await tx.insert(productTranslations).values({
    productId: product.id,
    locale: ctx.defaultLocale,
    name: item.name.slice(0, 300),
    description: item.description ?? "",
  });
  if (item.imageUrl) {
    await tx.insert(productImages).values({ productId: product.id, url: item.imageUrl, alt: item.name.slice(0, 300), position: 0 });
  }
  const [variant] = await tx
    .insert(variants)
    .values({
      productId: product.id,
      sku,
      priceCents,
      costCents: item.costCents,
      stock: item.stock ?? 0,
      supplierSku: item.supplierSku,
      ean: item.ean,
      weightGrams: item.weightGrams ?? 0,
    })
    .returning({ id: variants.id });
  if (!variant) throw new Error("Artikel nicht angelegt: Variante konnte nicht gespeichert werden");
  await recordPriceChange(tx, variant.id, priceCents, "feed");
}

/**
 * Sperrt die Varianten (FOR UPDATE) und liefert ihren aktuellen Bestand sowie die beim Lieferanten noch nicht
 * abgezogenen Reservierungen je Variante: Positionen unbezahlter Bestellungen (pending_payment) sowie bezahlter,
 * noch nicht abgeschlossener Bestellungen, deren Lieferantenbestellung noch nicht uebermittelt wurde (oder fehlt).
 * reserveStock zieht diese Mengen direkt von variants.stock ab und releaseStock bucht sie spaeter zurueck;
 * der Feed-Wert des Lieferanten enthaelt sie noch. Die Sperre haelt nebenlaeufige Reservierungen bis zum Commit an,
 * damit zwischen Lesen und Schreiben keine Reservierung verloren geht.
 */
async function lockVariantsWithReservations(tx: Tx, variantIds: string[]): Promise<{ stock: Map<string, number>; reserved: Map<string, number> }> {
  const stock = new Map<string, number>();
  const reserved = new Map<string, number>();
  if (variantIds.length === 0) return { stock, reserved };
  const locked = await tx.select({ id: variants.id, stock: variants.stock }).from(variants).where(inArray(variants.id, variantIds)).for("update");
  for (const row of locked) stock.set(row.id, row.stock);
  const rows = await tx
    .select({ variantId: orderItems.variantId, quantity: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`.mapWith(Number) })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(purchaseOrderItems, eq(purchaseOrderItems.orderItemId, orderItems.id))
    .leftJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId))
    .where(
      and(
        inArray(orderItems.variantId, variantIds),
        or(
          eq(orders.status, "pending_payment"),
          and(
            inArray(orders.status, ["paid", "processing", "partially_refunded"]),
            or(isNull(purchaseOrders.id), inArray(purchaseOrders.status, ["pending", "failed"])),
          ),
        ),
      ),
    )
    .groupBy(orderItems.variantId);
  for (const row of rows) if (row.variantId) reserved.set(row.variantId, row.quantity);
  return { stock, reserved };
}

/** Gleicht den gemappten Katalog mit dem Bestand des Lieferanten ab. */
async function reconcileCatalog(supplier: SupplierRow, catalog: CatalogResult): Promise<SyncStats> {
  const db = await getDb();
  const settings = await getSettings();
  const mapping = supplier.feedMapping;
  const markupBp = mapping?.markupBp ?? null;
  const createMissing = mapping?.createMissing === true;
  const pricesIncludeVat = settings.tax.pricesIncludeVat;
  const needsPrice = markupBp !== null || createMissing;
  const ctx: PricingContext = {
    markupBp,
    createMissing,
    pricesIncludeVat,
    vatRateBp: needsPrice && pricesIncludeVat ? await getVatRate("IT", "standard") : 0,
    defaultLocale: settings.shop.defaultLocale,
  };

  const errors = new ErrorLog();
  const stats: SyncStats = { read: 0, updated: 0, created: 0, skipped: 0, deactivated: 0, errors: [] };
  const seen = new Set<string>();
  const valid: Extract<FeedRowResult, { ok: true }>[] = [];
  for (const row of catalog.rows) {
    stats.read++;
    if (!row.ok) {
      errors.add(`Zeile ${row.line}: ${row.error}`);
      if (row.supplierSku) seen.add(row.supplierSku);
      continue;
    }
    if (seen.has(row.item.supplierSku)) {
      errors.add(`Zeile ${row.line}: Lieferanten-SKU ${row.item.supplierSku} kommt mehrfach vor`);
      continue;
    }
    seen.add(row.item.supplierSku);
    valid.push(row);
  }
  // Ohne einen einzigen gueltigen Artikel wird nichts abgeglichen - sonst wuerde ein
  // leerer oder falsch gemappter Feed den gesamten Bestand des Lieferanten auf 0 setzen.
  if (valid.length === 0) {
    const first = errors.toArray()[0];
    throw new DomainError("feed_empty", `Der Feed enthaelt keine gueltigen Artikel${first ? ` (${first})` : ""}`);
  }

  const existingRows = await db
    .select({ id: variants.id, supplierSku: variants.supplierSku, stock: variants.stock, costCents: variants.costCents, priceCents: variants.priceCents })
    .from(variants)
    .innerJoin(products, eq(variants.productId, products.id))
    .where(and(eq(products.supplierId, supplier.id), isNotNull(variants.supplierSku)));
  const existing = new Map<string, VariantRef[]>();
  for (const r of existingRows) {
    if (r.supplierSku === null) continue;
    const list = existing.get(r.supplierSku) ?? [];
    list.push({ id: r.id, stock: r.stock, costCents: r.costCents, priceCents: r.priceCents });
    existing.set(r.supplierSku, list);
  }

  const categoryIndex = createMissing && valid.some((r) => r.item.category) ? await loadCategoryIndex(db) : new Map<string, string>();

  for (let offset = 0; offset < valid.length; offset += BATCH_SIZE) {
    const batch = valid.slice(offset, offset + BATCH_SIZE);
    const delta = { updated: 0, created: 0, skipped: 0 };
    const batchErrors: string[] = [];
    try {
      await db.transaction(async (tx) => {
        const now = new Date();
        // Bestand und offene Reservierungen der betroffenen Varianten unter Zeilensperre lesen.
        const batchVariantIds = batch.flatMap((row) => (existing.get(row.item.supplierSku) ?? []).map((v) => v.id));
        const { stock: currentStock, reserved } = await lockVariantsWithReservations(tx, batchVariantIds);
        // Artikel ohne Variante im Katalog, die auch nicht als Entwurf angelegt wurden: Kandidaten fuer den Product Finder.
        const unmatched: FinderCandidateRow[] = [];
        for (const row of batch) {
          const item = row.item;
          const matches = existing.get(item.supplierSku);
          if (!matches) {
            if (!createMissing) {
              delta.skipped++;
              unmatched.push({ ...item, raw: row.raw });
              continue;
            }
            try {
              // Savepoint: scheitert die Anlage eines Artikels, bleibt der Rest des Batches erhalten.
              await tx.transaction((sp) => createDraftProduct(sp, supplier, item, ctx, categoryIndex));
              delta.created++;
            } catch (e) {
              batchErrors.push(`Zeile ${row.line} (${item.supplierSku}): ${errorMessage(e)}`);
              unmatched.push({ ...item, raw: row.raw });
            }
            continue;
          }
          let targetPrice: number | null = null;
          if (markupBp !== null && item.costCents !== null && item.costCents > 0) {
            targetPrice = computeSalePriceCents({ costCents: item.costCents, markupBp, pricesIncludeVat, vatRateBp: ctx.vatRateBp });
          }
          let changed = false;
          for (const v of matches) {
            const patch: { stock?: number; costCents?: number; priceCents?: number } = {};
            if (item.stock !== null) {
              // Lieferantenbestand abzueglich der Reservierungen, die der Lieferant noch nicht sieht; darf negativ
              // werden, damit releaseStock spaeter exakt zurueckbucht und kein Phantombestand entsteht.
              const target = item.stock - (reserved.get(v.id) ?? 0);
              if (target !== (currentStock.get(v.id) ?? v.stock)) patch.stock = target;
            }
            if (item.costCents !== null && item.costCents !== v.costCents) patch.costCents = item.costCents;
            if (targetPrice !== null && targetPrice !== v.priceCents) patch.priceCents = targetPrice;
            if (Object.keys(patch).length === 0) continue;
            await tx.update(variants).set({ ...patch, updatedAt: now }).where(eq(variants.id, v.id));
            // Omnibus: Preisaenderung in die Preis-Historie (gleicher tx).
            if (patch.priceCents !== undefined) await recordPriceChange(tx, v.id, patch.priceCents, "feed", now);
            changed = true;
          }
          if (changed) delta.updated++;
          else delta.skipped++;
        }
        if (unmatched.length > 0) {
          try {
            // Savepoint: ein Fehler im Product Finder darf den Bestandsabgleich dieses Batches nicht verwerfen.
            await tx.transaction(async (sp) => {
              // Direkt aus service.ts: ohne die Job-Registrierung des Finder-Index.
              const { upsertCandidatesFromFeed } = await import("@/server/finder/service");
              await upsertCandidatesFromFeed(supplier.id, unmatched, { tx: sp });
            });
          } catch (e) {
            batchErrors.push(`Product Finder: ${unmatched.length} Artikel nicht als Kandidaten erfasst (${errorMessage(e)})`);
          }
        }
      });
      stats.updated += delta.updated;
      stats.created += delta.created;
      stats.skipped += delta.skipped;
      for (const m of batchErrors) errors.add(m);
    } catch (e) {
      const firstLine = batch[0]?.line ?? 0;
      const lastLine = batch[batch.length - 1]?.line ?? firstLine;
      errors.add(`Zeilen ${firstLine}-${lastLine}: Batch nicht gespeichert (${errorMessage(e)})`);
    }
  }

  // Varianten des Lieferanten, die im Feed fehlen: Lieferantenbestand 0 (abzueglich offener Reservierungen), nicht loeschen.
  const missingIds: string[] = [];
  for (const [sku, list] of existing) {
    if (seen.has(sku)) continue;
    for (const v of list) missingIds.push(v.id);
  }
  for (let offset = 0; offset < missingIds.length; offset += 500) {
    const chunk = missingIds.slice(offset, offset + 500);
    const deactivated = await db.transaction(async (tx) => {
      const { stock: currentStock, reserved } = await lockVariantsWithReservations(tx, chunk);
      const now = new Date();
      let count = 0;
      for (const id of chunk) {
        const target = 0 - (reserved.get(id) ?? 0);
        if (currentStock.get(id) === target) continue;
        await tx.update(variants).set({ stock: target, updatedAt: now }).where(eq(variants.id, id));
        count++;
      }
      return count;
    });
    stats.deactivated += deactivated;
  }

  stats.errors = errors.toArray();
  return stats;
}

async function executeImport(supplier: SupplierRow, load: () => Promise<CatalogResult>): Promise<{ runId: string }> {
  const db = await getDb();
  const [running] = await db
    .select({ id: supplierSyncRuns.id })
    .from(supplierSyncRuns)
    .where(
      and(
        eq(supplierSyncRuns.supplierId, supplier.id),
        eq(supplierSyncRuns.status, "running"),
        gt(supplierSyncRuns.startedAt, new Date(Date.now() - RUNNING_STALE_MS)),
      ),
    )
    .limit(1);
  if (running) {
    throw new DomainError("feed_sync_running", `Fuer Lieferant ${supplier.code} laeuft bereits ein Abgleich`, { runId: running.id });
  }
  const [run] = await db.insert(supplierSyncRuns).values({ supplierId: supplier.id }).returning({ id: supplierSyncRuns.id });
  if (!run) throw new DomainError("feed_sync_failed", "Protokolleintrag konnte nicht angelegt werden");
  try {
    const catalog = await load();
    const stats = await reconcileCatalog(supplier, catalog);
    const now = new Date();
    await db.update(supplierSyncRuns).set({ status: "succeeded", stats, finishedAt: now }).where(eq(supplierSyncRuns.id, run.id));
    await db.update(suppliers).set({ lastSyncAt: now }).where(eq(suppliers.id, supplier.id));
    return { runId: run.id };
  } catch (e) {
    const now = new Date();
    const message = errorMessage(e);
    await db
      .update(supplierSyncRuns)
      .set({ status: "failed", error: message.slice(0, 2000), finishedAt: now })
      .where(eq(supplierSyncRuns.id, run.id));
    // Auch nach einem Fehlschlag gilt der Lieferant als "gerade versucht" (naechster Versuch nach Intervall bzw. Job-Wiederholung).
    // lastSyncAt ist deshalb nur der Planungszeitpunkt, NICHT der Feedstand: das Control Center (gate.ts,
    // lastSuccessfulFeedSyncAt) bewertet das Alter von Bestand/Einkaufspreis ueber den letzten erfolgreichen Lauf.
    await db.update(suppliers).set({ lastSyncAt: now }).where(eq(suppliers.id, supplier.id));
    throw new DomainError("feed_sync_failed", message, { runId: run.id, cause: e instanceof DomainError ? e.code : "error" });
  }
}

/** Feed des Lieferanten abrufen und abgleichen. Der Lauf wird in supplier_sync_runs protokolliert. */
export async function syncSupplierFeed(supplierId: string): Promise<{ runId: string }> {
  const supplier = await loadSupplier(supplierId);
  const settings = await getSettings();
  return executeImport(supplier, async () => {
    const adapter = resolveCatalogAdapter(supplier);
    if (!adapter) {
      throw new DomainError("feed_not_configured", `Lieferant ${supplier.code} hat keinen abrufbaren Katalog (Typ ${supplier.type})`);
    }
    return adapter.fetchCatalog({ supplier, credentials: decryptCredentials(supplier), defaultLocale: settings.shop.defaultLocale });
  });
}

const formatSchema = z.enum(["csv", "xml"]);

/** Derselbe Abgleich aus einer hochgeladenen Datei (Feldzuordnung des Lieferanten). */
export async function importFeedFromText(supplierId: string, text: string, format: FeedFormat): Promise<{ runId: string }> {
  const fmt = parseInput(formatSchema, format);
  const content = parseInput(z.string(), text);
  const supplier = await loadSupplier(supplierId);
  return executeImport(supplier, async () => {
    if (Buffer.byteLength(content, "utf8") > FEED_MAX_BYTES) {
      throw new DomainError("feed_too_large", `Datei ist groesser als ${Math.floor(FEED_MAX_BYTES / (1024 * 1024))} MB`);
    }
    if (!supplier.feedMapping) throw new DomainError("feed_mapping_missing", `Lieferant ${supplier.code}: keine Feldzuordnung hinterlegt`);
    return mapParsedFeed(parseFeedText(content, fmt, supplier.feedMapping), supplier.feedMapping);
  });
}

export type FeedTestResult = {
  format: FeedFormat;
  /** Erkannte Spalten (CSV-Kopf bzw. XML-Pfade) fuer die Mapping-Maske. */
  columns: string[];
  /** XML: verwendeter bzw. automatisch erkannter Artikel-Pfad. */
  itemPath: string | null;
  totalRows: number;
  /** Die ersten 5 Zeilen: Rohwerte und - sofern eine Feldzuordnung vorliegt - das gemappte Ergebnis. */
  rows: { line: number; raw: Record<string, string>; item: FeedItem | null; error: string | null }[];
};

const testFeedInputSchema = z.union([
  uuidSchema,
  z.object({
    url: z.string().trim().min(1).max(2000),
    type: z.enum(["csv_feed", "xml_feed", "csv", "xml"]),
    mapping: z
      .object({
        delimiter: feedMappingSchema.shape.delimiter,
        itemPath: feedMappingSchema.shape.itemPath,
        fields: feedMappingSchema.shape.fields.optional(),
      })
      .nullish(),
  }),
]);

export type TestFeedInput =
  | string
  | { url: string; type: "csv_feed" | "xml_feed" | "csv" | "xml"; mapping?: (Omit<FeedMapping, "fields"> & { fields?: FeedMapping["fields"] }) | null };

/**
 * Ruft einen Feed ab und zeigt Spalten sowie die ersten 5 gemappten Zeilen - ohne zu schreiben.
 * Akzeptiert eine Lieferanten-ID (gespeicherte Konfiguration) oder eine noch nicht gespeicherte Konfiguration.
 */
export async function testFeed(input: TestFeedInput): Promise<FeedTestResult> {
  const parsedInput = parseInput(testFeedInputSchema, input);
  let url: string;
  let format: FeedFormat;
  let delimiter: string | undefined;
  let itemPath: string | undefined;
  let fields: FeedMapping["fields"] | undefined;
  let headers: Record<string, string> = {};
  if (typeof parsedInput === "string") {
    const supplier = await loadSupplier(parsedInput);
    if (supplier.type !== "csv_feed" && supplier.type !== "xml_feed") {
      throw new DomainError("feed_not_configured", `Lieferant ${supplier.code} hat keinen Datei-Feed (Typ ${supplier.type})`);
    }
    if (!supplier.feedUrl) throw new DomainError("feed_url_missing", `Lieferant ${supplier.code}: keine Feed-URL hinterlegt`);
    url = supplier.feedUrl;
    format = supplier.type === "csv_feed" ? "csv" : "xml";
    delimiter = supplier.feedMapping?.delimiter;
    itemPath = supplier.feedMapping?.itemPath;
    fields = supplier.feedMapping?.fields;
    headers = authHeadersFromCredentials(decryptCredentials(supplier));
  } else {
    url = parsedInput.url;
    format = parsedInput.type === "csv_feed" || parsedInput.type === "csv" ? "csv" : "xml";
    delimiter = parsedInput.mapping?.delimiter;
    itemPath = parsedInput.mapping?.itemPath;
    fields = parsedInput.mapping?.fields;
  }
  const { text } = await fetchFeedText(url, { headers });
  const parsed = parseFeedText(text, format, { delimiter, itemPath });
  const head = { columns: parsed.columns, records: parsed.records.slice(0, 5), itemPath: parsed.itemPath };
  const rows: FeedTestResult["rows"] = fields
    ? mapParsedFeed(head, { fields }).rows.map((r) => ({
        line: r.line,
        raw: r.raw,
        item: r.ok ? r.item : null,
        error: r.ok ? null : r.error,
      }))
    : head.records.map((r) => ({ line: r.line, raw: r.values, item: null, error: r.error ?? null }));
  return { format, columns: parsed.columns, itemPath: parsed.itemPath ?? null, totalRows: parsed.records.length, rows };
}
