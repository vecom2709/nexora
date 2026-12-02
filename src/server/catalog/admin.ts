import "server-only";
import { and, asc, count, desc, eq, exists, gt, ilike, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import {
  categories,
  categoryTranslations,
  orderItems,
  productImages,
  productTranslations,
  products,
  suppliers,
  variants,
} from "@/db/schema";
import type { Locale } from "@/lib/countries";
import { isMediaUrl } from "@/lib/media";
import { netFromGross, roundHalfUp } from "@/lib/money";
import { DomainError, type VatClass } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { bestLocaleSql, isForeignKeyViolation, isUniqueViolation, likePattern, localeSchema, parseInput, searchTerms, uuidSchema } from "./shared";
import { recordPriceChange } from "./price-history";
import { nextFreeSlug, slugify, SLUG_MAX_LENGTH } from "./slug";

/* ------------------------------------------------------------------ */
/* Typen                                                               */
/* ------------------------------------------------------------------ */

export type ProductStatus = "draft" | "active" | "archived";

export type AdminProductTranslation = {
  locale: Locale;
  name: string;
  description: string;
  seoTitle: string | null;
  seoDescription: string | null;
};

export type AdminProductImage = { id: string; url: string; alt: string | null; position: number };

export type AdminVariant = {
  id: string;
  productId: string;
  sku: string;
  title: string;
  options: Record<string, string>;
  priceCents: number;
  compareAtCents: number | null;
  /** Einkaufspreis netto. */
  costCents: number;
  stock: number;
  allowBackorder: boolean;
  supplierSku: string | null;
  ean: string | null;
  weightGrams: number;
  active: boolean;
  position: number;
  /** Nettoerloes je Stueck bei Inlandsverkauf; null, wenn der Steuersatz fehlt. */
  netPriceCents: number | null;
  /** netPriceCents - costCents. */
  marginCents: number | null;
  /** Marge in Basispunkten vom Nettoerloes; null bei Nettoerloes 0 oder fehlendem Steuersatz. */
  marginBp: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AdminProduct = {
  id: string;
  slug: string;
  status: ProductStatus;
  categoryId: string | null;
  supplierId: string | null;
  supplierName: string | null;
  brand: string | null;
  vatClass: VatClass;
  hsCode: string | null;
  originCountry: string | null;
  featured: boolean;
  /** true, sobald das Produkt in einer Bestellung vorkommt (dann wird archiviert statt geloescht). */
  hasOrders: boolean;
  translations: AdminProductTranslation[];
  images: AdminProductImage[];
  variants: AdminVariant[];
  createdAt: Date;
  updatedAt: Date;
};

export type AdminProductListItem = {
  id: string;
  slug: string;
  status: ProductStatus;
  /** Name in der Standardsprache (sonst erste vorhandene Uebersetzung, sonst Slug). */
  name: string;
  brand: string | null;
  featured: boolean;
  categoryId: string | null;
  supplierId: string | null;
  supplierName: string | null;
  imageUrl: string | null;
  variantCount: number;
  activeVariantCount: number;
  totalStock: number;
  /** Niedrigster Preis der aktiven Varianten. */
  minPriceCents: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AdminCategory = {
  id: string;
  slug: string;
  parentId: string | null;
  position: number;
  imageUrl: string | null;
  active: boolean;
  productCount: number;
  translations: { locale: Locale; name: string; description: string | null }[];
  createdAt: Date;
};

export type LowStockVariant = {
  variantId: string;
  productId: string;
  productSlug: string;
  productName: string;
  productStatus: ProductStatus;
  sku: string;
  title: string;
  stock: number;
  allowBackorder: boolean;
  supplierId: string | null;
  supplierSku: string | null;
};

/* ------------------------------------------------------------------ */
/* Eingabeschemata                                                     */
/* ------------------------------------------------------------------ */

/** Text, bei dem "" und null "kein Wert" bedeuten. */
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === null || v === "" ? null : v));

/** Bilder liegen extern (Lieferant/CDN): nur https, keine Zugangsdaten in der URL. */
export function isHttpsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:" && url.hostname.length > 0 && url.username === "" && url.password === "";
}

const httpsUrlSchema = z.string().trim().min(1).max(2048).refine(isHttpsUrl, { message: "Nur https-URLs sind erlaubt" });
/** Kategoriebild: https-URL oder ein Bild aus der eigenen Medienbibliothek ("/media/<name>"). */
const categoryImageSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => isHttpsUrl(value) || isMediaUrl(value), { message: "Nur https-URLs oder Bilder aus der Medienbibliothek (/media/…) sind erlaubt" });

const vatClassSchema = z.enum(["standard", "reduced", "super_reduced", "zero"]);
const statusSchema = z.enum(["draft", "active", "archived"]);
const originCountrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, { message: "ISO-3166-1-alpha-2-Code erwartet" });
const hsCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{4}(?:[. ]?\d{2}){0,3}$/, { message: "HS-Code mit 4 bis 10 Ziffern erwartet" });

const productTranslationSchema = z.object({
  locale: localeSchema,
  name: z.string().trim().min(1).max(200),
  description: z.string().max(50_000).default(""),
  seoTitle: nullableText(200).optional(),
  seoDescription: nullableText(500).optional(),
});

const imageSchema = z.object({ url: httpsUrlSchema, alt: nullableText(300).optional() });

const MAX_PRICE_CENTS = 100_000_000;
const MAX_STOCK = 10_000_000;

const variantFields = {
  sku: z.string().trim().min(1).max(64),
  title: z.string().trim().max(200),
  options: z.record(z.string().trim().min(1).max(50), z.string().trim().max(100)),
  priceCents: z.number().int().min(0).max(MAX_PRICE_CENTS),
  compareAtCents: z.number().int().min(1).max(MAX_PRICE_CENTS).nullable(),
  costCents: z.number().int().min(0).max(MAX_PRICE_CENTS),
  allowBackorder: z.boolean(),
  supplierSku: nullableText(100),
  ean: nullableText(32),
  weightGrams: z.number().int().min(0).max(1_000_000),
  active: z.boolean(),
  position: z.number().int().min(0).max(100_000),
};

const createVariantSchema = z.object({
  sku: variantFields.sku,
  title: variantFields.title.default(""),
  options: variantFields.options.default({}),
  priceCents: variantFields.priceCents,
  compareAtCents: variantFields.compareAtCents.optional(),
  costCents: variantFields.costCents.default(0),
  stock: z.number().int().min(0).max(MAX_STOCK).default(0),
  allowBackorder: variantFields.allowBackorder.default(false),
  supplierSku: variantFields.supplierSku.optional(),
  ean: variantFields.ean.optional(),
  weightGrams: variantFields.weightGrams.default(0),
  active: variantFields.active.default(true),
  position: variantFields.position.optional(),
});

// Bestand wird bewusst nicht ueber updateVariant geaendert, sondern atomar ueber adjustStock/setStock.
const updateVariantSchema = z.object(variantFields).partial();

const createProductSchema = z.object({
  slug: z.string().trim().min(1).max(200).optional(),
  categoryId: uuidSchema.nullable().optional(),
  supplierId: uuidSchema.nullable().optional(),
  brand: nullableText(120).optional(),
  vatClass: vatClassSchema.default("standard"),
  hsCode: hsCodeSchema.nullable().optional(),
  originCountry: originCountrySchema.nullable().optional(),
  featured: z.boolean().default(false),
  translations: z.array(productTranslationSchema).min(1).max(20),
  variants: z.array(createVariantSchema).max(200).default([]),
  images: z.array(imageSchema).max(50).default([]),
});

const updateProductSchema = z.object({
  slug: z.string().trim().min(1).max(200).optional(),
  categoryId: uuidSchema.nullable().optional(),
  supplierId: uuidSchema.nullable().optional(),
  brand: nullableText(120).optional(),
  vatClass: vatClassSchema.optional(),
  hsCode: hsCodeSchema.nullable().optional(),
  originCountry: originCountrySchema.nullable().optional(),
  featured: z.boolean().optional(),
});

const categoryTranslationSchema = z.object({
  locale: localeSchema,
  name: z.string().trim().min(1).max(200),
  description: nullableText(5000).optional(),
});

const createCategorySchema = z.object({
  slug: z.string().trim().min(1).max(200).optional(),
  parentId: uuidSchema.nullable().optional(),
  position: z.number().int().min(0).max(100_000).default(0),
  imageUrl: categoryImageSchema.nullable().optional(),
  active: z.boolean().default(true),
  translations: z.array(categoryTranslationSchema).min(1).max(20),
});

const updateCategorySchema = z.object({
  slug: z.string().trim().min(1).max(200).optional(),
  parentId: uuidSchema.nullable().optional(),
  position: z.number().int().min(0).max(100_000).optional(),
  imageUrl: categoryImageSchema.nullable().optional(),
  active: z.boolean().optional(),
});

const adminListSchema = z.object({
  status: statusSchema.optional(),
  supplierId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  search: z.string().max(500).optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export type CreateProductInput = z.input<typeof createProductSchema>;
export type UpdateProductInput = z.input<typeof updateProductSchema>;
export type ProductTranslationInput = z.input<typeof productTranslationSchema>;
export type ProductImageInput = z.input<typeof imageSchema>;
export type CreateVariantInput = z.input<typeof createVariantSchema>;
export type UpdateVariantInput = z.input<typeof updateVariantSchema>;
export type CreateCategoryInput = z.input<typeof createCategorySchema>;
export type UpdateCategoryInput = z.input<typeof updateCategorySchema>;
export type CategoryTranslationInput = z.input<typeof categoryTranslationSchema>;
export type AdminProductListQuery = z.input<typeof adminListSchema>;

/* ------------------------------------------------------------------ */
/* Interne Helfer                                                      */
/* ------------------------------------------------------------------ */

const SLUG_RETRIES = 5;

function assertUniqueLocales(list: { locale: string }[]): void {
  const seen = new Set<string>();
  for (const t of list) {
    if (seen.has(t.locale)) throw new DomainError("invalid_input", `Sprache "${t.locale}" ist mehrfach angegeben`, { locale: t.locale });
    seen.add(t.locale);
  }
}

/** Normalisiert einen ausdruecklich angegebenen Slug; leer nach Normalisierung ist ungueltig. */
function explicitSlug(input: string): string {
  const slug = slugify(input);
  if (!slug) throw new DomainError("invalid_input", "Slug enthaelt keine verwertbaren Zeichen", { slug: input });
  return slug;
}

async function freeSlug(tx: DbOrTx, kind: "product" | "category", base: string): Promise<string> {
  const table = kind === "product" ? products : categories;
  // Praefix vor einem moeglichen Zaehlersuffix, damit auch gekuerzte Kandidaten gefunden werden.
  const prefix = base.slice(0, SLUG_MAX_LENGTH - 8);
  const rows = await tx
    .select({ slug: table.slug })
    .from(table)
    .where(ilike(table.slug, `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
  return nextFreeSlug(
    base,
    rows.map((r) => r.slug),
  );
}

async function slugExists(tx: DbOrTx, kind: "product" | "category", slug: string, exceptId?: string): Promise<boolean> {
  const table = kind === "product" ? products : categories;
  const rows = await tx
    .select({ id: table.id })
    .from(table)
    .where(exceptId ? and(eq(table.slug, slug), ne(table.id, exceptId)) : eq(table.slug, slug))
    .limit(1);
  return rows.length > 0;
}

async function requireProduct(tx: DbOrTx, productId: string): Promise<typeof products.$inferSelect> {
  const rows = await tx.select().from(products).where(eq(products.id, productId)).limit(1);
  const row = rows[0];
  if (!row) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  return row;
}

async function requireVariant(tx: DbOrTx, variantId: string): Promise<typeof variants.$inferSelect> {
  const rows = await tx.select().from(variants).where(eq(variants.id, variantId)).limit(1);
  const row = rows[0];
  if (!row) throw new DomainError("variant_not_found", `Variante ${variantId} nicht gefunden`, { variantId });
  return row;
}

async function requireCategory(tx: DbOrTx, categoryId: string): Promise<typeof categories.$inferSelect> {
  const rows = await tx.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
  const row = rows[0];
  if (!row) throw new DomainError("category_not_found", `Kategorie ${categoryId} nicht gefunden`, { categoryId });
  return row;
}

async function requireSupplier(tx: DbOrTx, supplierId: string): Promise<void> {
  const rows = await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
  if (rows.length === 0) throw new DomainError("supplier_not_found", `Lieferant ${supplierId} nicht gefunden`, { supplierId });
}

async function touchProduct(tx: DbOrTx, productId: string): Promise<void> {
  await tx.update(products).set({ updatedAt: new Date() }).where(eq(products.id, productId));
}

async function assertSkusFree(tx: DbOrTx, skus: string[], exceptVariantId?: string): Promise<void> {
  if (skus.length === 0) return;
  const seen = new Set<string>();
  for (const sku of skus) {
    if (seen.has(sku)) throw new DomainError("sku_taken", `SKU "${sku}" ist mehrfach angegeben`, { sku });
    seen.add(sku);
  }
  const rows = await tx
    .select({ sku: variants.sku })
    .from(variants)
    .where(exceptVariantId ? and(inArray(variants.sku, skus), ne(variants.id, exceptVariantId)) : inArray(variants.sku, skus))
    .limit(1);
  const taken = rows[0];
  if (taken) throw new DomainError("sku_taken", `SKU "${taken.sku}" ist bereits vergeben`, { sku: taken.sku });
}

function assertCompareAt(priceCents: number, compareAtCents: number | null | undefined): void {
  if (compareAtCents !== null && compareAtCents !== undefined && compareAtCents <= priceCents) {
    throw new DomainError("invalid_input", "Der Streichpreis muss ueber dem Verkaufspreis liegen", { priceCents, compareAtCents });
  }
}

/** Gruende, die einer Aktivierung entgegenstehen (leer = aktivierbar). */
async function activationProblems(tx: DbOrTx, productId: string, defaultLocale: Locale): Promise<string[]> {
  const problems: string[] = [];
  const sellable = await tx
    .select({ id: variants.id })
    .from(variants)
    .where(and(eq(variants.productId, productId), eq(variants.active, true), gt(variants.priceCents, 0)))
    .limit(1);
  if (sellable.length === 0) problems.push("no_active_variant_with_price");
  const named = await tx
    .select({ name: productTranslations.name })
    .from(productTranslations)
    .where(and(eq(productTranslations.productId, productId), eq(productTranslations.locale, defaultLocale)))
    .limit(1);
  if (!named[0] || named[0].name.trim() === "") problems.push("missing_default_locale_name");
  return problems;
}

/**
 * Ein aktives Produkt darf durch Variantenaenderungen nicht unverkaeuflich werden.
 * Die Standardsprache wird vom Aufrufer VOR der Transaktion gelesen: getSettings() nutzt die
 * globale Verbindung und wuerde bei nur einer Verbindung (PGlite) auf die offene Transaktion warten.
 */
async function assertActiveProductStaysSellable(tx: DbOrTx, productId: string, defaultLocale: Locale): Promise<void> {
  const product = await requireProduct(tx, productId);
  if (product.status !== "active") return;
  const problems = await activationProblems(tx, productId, defaultLocale);
  if (problems.length > 0) {
    throw new DomainError(
      "product_requires_sellable_variant",
      "Ein aktives Produkt braucht mindestens eine aktive Variante mit Preis > 0; Produkt zuerst deaktivieren",
      { productId, problems },
    );
  }
}

async function productHasOrders(tx: DbOrTx, productId: string): Promise<boolean> {
  const variantIds = tx.select({ id: variants.id }).from(variants).where(eq(variants.productId, productId));
  const rows = await tx
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(or(eq(orderItems.productId, productId), inArray(orderItems.variantId, variantIds)))
    .limit(1);
  return rows.length > 0;
}

/**
 * Nettoerloes je Stueck bei Inlandsverkauf (Grundlage der Margenanzeige):
 * - Preise netto gefuehrt oder regime forfettario (kein IVA-Ausweis): Preis = Erloes.
 * - regime ordinario mit Bruttopreisen: IVA des Sitzlandes herausrechnen.
 */
async function netPriceResolver(vatClass: VatClass): Promise<(priceCents: number) => number | null> {
  const settings = await getSettings();
  if (!settings.tax.pricesIncludeVat || settings.tax.regime === "forfettario") return (p) => p;
  try {
    const tax = await import("@/server/tax");
    const rateBp = await tax.getVatRate(settings.company.address.country, vatClass);
    return (p) => netFromGross(p, rateBp);
  } catch (error) {
    if (error instanceof DomainError && error.code === "vat_rate_missing") return () => null;
    throw error;
  }
}

function toAdminVariant(v: typeof variants.$inferSelect, netPrice: (priceCents: number) => number | null): AdminVariant {
  const netPriceCents = netPrice(v.priceCents);
  const marginCents = netPriceCents === null ? null : netPriceCents - v.costCents;
  const marginBp = netPriceCents === null || marginCents === null || netPriceCents <= 0 ? null : roundHalfUp((marginCents * 10000) / netPriceCents);
  return {
    id: v.id,
    productId: v.productId,
    sku: v.sku,
    title: v.title,
    options: v.options,
    priceCents: v.priceCents,
    compareAtCents: v.compareAtCents,
    costCents: v.costCents,
    stock: v.stock,
    allowBackorder: v.allowBackorder,
    supplierSku: v.supplierSku,
    ean: v.ean,
    weightGrams: v.weightGrams,
    active: v.active,
    position: v.position,
    netPriceCents,
    marginCents,
    marginBp,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

async function loadAdminProduct(productId: string): Promise<AdminProduct> {
  const product = await adminGetProduct(productId);
  if (!product) throw new DomainError("product_not_found", `Produkt ${productId} nicht gefunden`, { productId });
  return product;
}

/* ------------------------------------------------------------------ */
/* Produkte                                                            */
/* ------------------------------------------------------------------ */

/** Legt ein Produkt als Entwurf an (inkl. Uebersetzungen, optional Varianten und Bilder). */
export async function createProduct(input: CreateProductInput): Promise<AdminProduct> {
  const data = parseInput(createProductSchema, input);
  assertUniqueLocales(data.translations);
  for (const v of data.variants) assertCompareAt(v.priceCents, v.compareAtCents);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;

  const isExplicit = data.slug !== undefined;
  const nameSource = data.translations.find((t) => t.locale === defaultLocale) ?? data.translations[0];
  const base = data.slug !== undefined ? explicitSlug(data.slug) : slugify(nameSource?.name ?? "") || "product";

  for (let attempt = 0; attempt < SLUG_RETRIES; attempt++) {
    try {
      const productId = await db.transaction(async (tx) => {
        if (data.categoryId) await requireCategory(tx, data.categoryId);
        if (data.supplierId) await requireSupplier(tx, data.supplierId);
        if (isExplicit && (await slugExists(tx, "product", base))) {
          throw new DomainError("slug_taken", `Slug "${base}" ist bereits vergeben`, { slug: base });
        }
        await assertSkusFree(
          tx,
          data.variants.map((v) => v.sku),
        );
        const slug = isExplicit ? base : await freeSlug(tx, "product", base);
        const inserted = await tx
          .insert(products)
          .values({
            slug,
            status: "draft",
            categoryId: data.categoryId ?? null,
            supplierId: data.supplierId ?? null,
            brand: data.brand ?? null,
            vatClass: data.vatClass,
            hsCode: data.hsCode ?? null,
            originCountry: data.originCountry ?? null,
            featured: data.featured,
          })
          .returning({ id: products.id });
        const id = inserted[0]?.id;
        if (!id) throw new Error("Produkt konnte nicht angelegt werden");
        await tx.insert(productTranslations).values(
          data.translations.map((t) => ({
            productId: id,
            locale: t.locale,
            name: t.name,
            description: t.description,
            seoTitle: t.seoTitle ?? null,
            seoDescription: t.seoDescription ?? null,
          })),
        );
        if (data.variants.length > 0) {
          const created = await tx
            .insert(variants)
            .values(
              data.variants.map((v, index) => ({
                productId: id,
                sku: v.sku,
                title: v.title,
                options: v.options,
                priceCents: v.priceCents,
                compareAtCents: v.compareAtCents ?? null,
                costCents: v.costCents,
                stock: v.stock,
                allowBackorder: v.allowBackorder,
                supplierSku: v.supplierSku ?? null,
                ean: v.ean ?? null,
                weightGrams: v.weightGrams,
                active: v.active,
                position: v.position ?? index,
              })),
            )
            .returning({ id: variants.id, priceCents: variants.priceCents });
          // Omnibus: Anfangspreis jeder neuen Variante in die Preis-Historie.
          for (const v of created) await recordPriceChange(tx, v.id, v.priceCents, "admin");
        }
        if (data.images.length > 0) {
          await tx.insert(productImages).values(data.images.map((img, index) => ({ productId: id, url: img.url, alt: img.alt ?? null, position: index })));
        }
        return id;
      });
      return await loadAdminProduct(productId);
    } catch (error) {
      if (isUniqueViolation(error, "variants_sku_uq")) throw new DomainError("sku_taken", "SKU ist bereits vergeben");
      if (isUniqueViolation(error, "products_slug_uq")) {
        if (isExplicit) throw new DomainError("slug_taken", `Slug "${base}" ist bereits vergeben`, { slug: base });
        continue; // paralleles Anlegen mit gleichem Namen: naechsten freien Slug bestimmen
      }
      throw error;
    }
  }
  throw new DomainError("slug_taken", `Kein freier Slug fuer "${base}" gefunden`, { slug: base });
}

/** Aendert Stammdaten eines Produkts (Status ueber setProductStatus). */
export async function updateProduct(productId: string, patch: UpdateProductInput): Promise<AdminProduct> {
  const id = parseInput(uuidSchema, productId);
  const data = parseInput(updateProductSchema, patch);
  const db = await getDb();
  const slug = data.slug !== undefined ? explicitSlug(data.slug) : undefined;
  try {
    await db.transaction(async (tx) => {
      await requireProduct(tx, id);
      if (data.categoryId) await requireCategory(tx, data.categoryId);
      if (data.supplierId) await requireSupplier(tx, data.supplierId);
      if (slug !== undefined && (await slugExists(tx, "product", slug, id))) {
        throw new DomainError("slug_taken", `Slug "${slug}" ist bereits vergeben`, { slug });
      }
      await tx
        .update(products)
        .set({
          slug,
          categoryId: data.categoryId,
          supplierId: data.supplierId,
          brand: data.brand,
          vatClass: data.vatClass,
          hsCode: data.hsCode,
          originCountry: data.originCountry,
          featured: data.featured,
          updatedAt: new Date(),
        })
        .where(eq(products.id, id));
    });
  } catch (error) {
    if (isUniqueViolation(error, "products_slug_uq")) throw new DomainError("slug_taken", `Slug "${slug ?? ""}" ist bereits vergeben`, { slug });
    throw error;
  }
  return loadAdminProduct(id);
}

/**
 * Setzt den Produktstatus. Aktivieren nur mit mindestens einer aktiven Variante mit Preis > 0
 * und einem Namen in der Standardsprache; sonst DomainError("product_not_activatable").
 */
export async function setProductStatus(productId: string, status: ProductStatus): Promise<AdminProduct> {
  const id = parseInput(uuidSchema, productId);
  const next = parseInput(statusSchema, status);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  await db.transaction(async (tx) => {
    await requireProduct(tx, id);
    if (next === "active") {
      const problems = await activationProblems(tx, id, defaultLocale);
      if (problems.length > 0) {
        throw new DomainError("product_not_activatable", `Produkt kann nicht aktiviert werden: ${problems.join(", ")}`, {
          productId: id,
          problems,
          defaultLocale,
        });
      }
    }
    await tx.update(products).set({ status: next, updatedAt: new Date() }).where(eq(products.id, id));
  });
  return loadAdminProduct(id);
}

/** Loescht ein nie bestelltes Produkt endgueltig; bestellte Produkte werden stattdessen archiviert. */
export async function deleteProduct(productId: string): Promise<{ outcome: "deleted" | "archived" }> {
  const id = parseInput(uuidSchema, productId);
  const db = await getDb();
  return db.transaction(async (tx) => {
    await requireProduct(tx, id);
    if (await productHasOrders(tx, id)) {
      await tx.update(products).set({ status: "archived", updatedAt: new Date() }).where(eq(products.id, id));
      return { outcome: "archived" as const };
    }
    await tx.delete(products).where(eq(products.id, id));
    return { outcome: "deleted" as const };
  });
}

/** Legt die Uebersetzung einer Sprache an oder ersetzt sie vollstaendig. */
export async function upsertProductTranslation(productId: string, translation: ProductTranslationInput): Promise<void> {
  const id = parseInput(uuidSchema, productId);
  const data = parseInput(productTranslationSchema, translation);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await requireProduct(tx, id);
    const values = {
      name: data.name,
      description: data.description,
      seoTitle: data.seoTitle ?? null,
      seoDescription: data.seoDescription ?? null,
    };
    await tx
      .insert(productTranslations)
      .values({ productId: id, locale: data.locale, ...values })
      .onConflictDoUpdate({ target: [productTranslations.productId, productTranslations.locale], set: values });
    await touchProduct(tx, id);
  });
}

/* ------------------------------------------------------------------ */
/* Bilder                                                              */
/* ------------------------------------------------------------------ */

const MAX_IMAGES_PER_PRODUCT = 50;

/** Haengt ein Bild (https-URL) ans Ende der Bilderliste. */
export async function addProductImage(productId: string, image: ProductImageInput): Promise<AdminProductImage> {
  const id = parseInput(uuidSchema, productId);
  const data = parseInput(imageSchema, image);
  const db = await getDb();
  return db.transaction(async (tx) => {
    await requireProduct(tx, id);
    const stats = await tx
      .select({ n: count(), maxPosition: sql<number | null>`max(${productImages.position})`.mapWith(Number) })
      .from(productImages)
      .where(eq(productImages.productId, id));
    const n = stats[0]?.n ?? 0;
    if (n >= MAX_IMAGES_PER_PRODUCT) {
      throw new DomainError("too_many_images", `Hoechstens ${MAX_IMAGES_PER_PRODUCT} Bilder je Produkt`, { productId: id });
    }
    const position = n === 0 ? 0 : (stats[0]?.maxPosition ?? -1) + 1;
    const inserted = await tx
      .insert(productImages)
      .values({ productId: id, url: data.url, alt: data.alt ?? null, position })
      .returning();
    const row = inserted[0];
    if (!row) throw new Error("Bild konnte nicht gespeichert werden");
    await touchProduct(tx, id);
    return { id: row.id, url: row.url, alt: row.alt, position: row.position };
  });
}

export async function removeProductImage(imageId: string): Promise<void> {
  const id = parseInput(uuidSchema, imageId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const removed = await tx.delete(productImages).where(eq(productImages.id, id)).returning({ productId: productImages.productId });
    const row = removed[0];
    if (!row) throw new DomainError("image_not_found", `Bild ${id} nicht gefunden`, { imageId: id });
    await touchProduct(tx, row.productId);
  });
}

/** Neue Reihenfolge; `imageIds` muss genau die Bilder des Produkts enthalten. */
export async function reorderProductImages(productId: string, imageIds: string[]): Promise<void> {
  const id = parseInput(uuidSchema, productId);
  const ids = parseInput(z.array(uuidSchema).max(MAX_IMAGES_PER_PRODUCT), imageIds);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await requireProduct(tx, id);
    const existing = await tx.select({ id: productImages.id }).from(productImages).where(eq(productImages.productId, id));
    const existingIds = new Set(existing.map((e) => e.id));
    const wanted = new Set(ids);
    if (wanted.size !== ids.length || wanted.size !== existingIds.size || ids.some((i) => !existingIds.has(i))) {
      throw new DomainError("invalid_image_order", "Die Reihenfolge muss genau alle Bilder des Produkts enthalten", { productId: id });
    }
    for (const [index, imageId] of ids.entries()) {
      await tx.update(productImages).set({ position: index }).where(eq(productImages.id, imageId));
    }
    await touchProduct(tx, id);
  });
}

/* ------------------------------------------------------------------ */
/* Varianten und Bestand                                               */
/* ------------------------------------------------------------------ */

export async function createVariant(productId: string, input: CreateVariantInput): Promise<{ id: string }> {
  const id = parseInput(uuidSchema, productId);
  const data = parseInput(createVariantSchema, input);
  assertCompareAt(data.priceCents, data.compareAtCents);
  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      await requireProduct(tx, id);
      await assertSkusFree(tx, [data.sku]);
      let position = data.position;
      if (position === undefined) {
        const stats = await tx
          .select({ n: count(), maxPosition: sql<number | null>`max(${variants.position})`.mapWith(Number) })
          .from(variants)
          .where(eq(variants.productId, id));
        position = (stats[0]?.n ?? 0) === 0 ? 0 : (stats[0]?.maxPosition ?? -1) + 1;
      }
      const inserted = await tx
        .insert(variants)
        .values({
          productId: id,
          sku: data.sku,
          title: data.title,
          options: data.options,
          priceCents: data.priceCents,
          compareAtCents: data.compareAtCents ?? null,
          costCents: data.costCents,
          stock: data.stock,
          allowBackorder: data.allowBackorder,
          supplierSku: data.supplierSku ?? null,
          ean: data.ean ?? null,
          weightGrams: data.weightGrams,
          active: data.active,
          position,
        })
        .returning({ id: variants.id });
      const row = inserted[0];
      if (!row) throw new Error("Variante konnte nicht angelegt werden");
      await recordPriceChange(tx, row.id, data.priceCents, "admin");
      await touchProduct(tx, id);
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error, "variants_sku_uq")) throw new DomainError("sku_taken", `SKU "${data.sku}" ist bereits vergeben`, { sku: data.sku });
    throw error;
  }
}

export async function updateVariant(variantId: string, patch: UpdateVariantInput): Promise<void> {
  const id = parseInput(uuidSchema, variantId);
  const data = parseInput(updateVariantSchema, patch);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  try {
    await db.transaction(async (tx) => {
      const current = await requireVariant(tx, id);
      if (data.sku !== undefined && data.sku !== current.sku) await assertSkusFree(tx, [data.sku], id);
      const priceCents = data.priceCents ?? current.priceCents;
      const compareAtCents = data.compareAtCents === undefined ? current.compareAtCents : data.compareAtCents;
      assertCompareAt(priceCents, compareAtCents);
      await tx
        .update(variants)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(variants.id, id));
      if (priceCents !== current.priceCents) await recordPriceChange(tx, id, priceCents, "admin");
      await assertActiveProductStaysSellable(tx, current.productId, defaultLocale);
      await touchProduct(tx, current.productId);
    });
  } catch (error) {
    if (isUniqueViolation(error, "variants_sku_uq")) throw new DomainError("sku_taken", `SKU "${data.sku ?? ""}" ist bereits vergeben`, { sku: data.sku });
    throw error;
  }
}

/** Loescht eine nie bestellte Variante; bestellte Varianten werden deaktiviert (Historie bleibt nachvollziehbar). */
export async function deleteVariant(variantId: string): Promise<{ outcome: "deleted" | "deactivated" }> {
  const id = parseInput(uuidSchema, variantId);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  return db.transaction(async (tx) => {
    const current = await requireVariant(tx, id);
    const ordered = await tx.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.variantId, id)).limit(1);
    let outcome: "deleted" | "deactivated";
    if (ordered.length > 0) {
      await tx.update(variants).set({ active: false, updatedAt: new Date() }).where(eq(variants.id, id));
      outcome = "deactivated";
    } else {
      await tx.delete(variants).where(eq(variants.id, id));
      outcome = "deleted";
    }
    await assertActiveProductStaysSellable(tx, current.productId, defaultLocale);
    await touchProduct(tx, current.productId);
    return { outcome };
  });
}

/**
 * Bestandskorrektur um `delta` (atomar). Ohne Backorder darf der Bestand nicht unter 0 fallen.
 * Gibt den neuen Bestand zurueck.
 */
export async function adjustStock(variantId: string, delta: number): Promise<{ stock: number }> {
  const id = parseInput(uuidSchema, variantId);
  const change = parseInput(
    z
      .number()
      .int()
      .min(-MAX_STOCK)
      .max(MAX_STOCK)
      .refine((n) => n !== 0, { message: "delta darf nicht 0 sein" }),
    delta,
  );
  const db = await getDb();
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(variants)
      .set({ stock: sql`${variants.stock} + ${change}`, updatedAt: new Date() })
      .where(
        and(
          eq(variants.id, id),
          lte(sql`${variants.stock} + ${change}`, MAX_STOCK),
          or(sql`${variants.stock} + ${change} >= 0`, eq(variants.allowBackorder, true)),
        ),
      )
      .returning({ stock: variants.stock });
    const row = updated[0];
    if (row) return row;
    const current = await requireVariant(tx, id);
    throw new DomainError("stock_out_of_range", "Bestandskorrektur wuerde den zulaessigen Bereich verlassen", {
      variantId: id,
      stock: current.stock,
      delta: change,
    });
  });
}

/** Setzt den Bestand auf einen absoluten Wert (Inventur). */
export async function setStock(variantId: string, stock: number): Promise<{ stock: number }> {
  const id = parseInput(uuidSchema, variantId);
  const value = parseInput(z.number().int().min(0).max(MAX_STOCK), stock);
  const db = await getDb();
  const updated = await db.update(variants).set({ stock: value, updatedAt: new Date() }).where(eq(variants.id, id)).returning({ stock: variants.stock });
  const row = updated[0];
  if (!row) throw new DomainError("variant_not_found", `Variante ${id} nicht gefunden`, { variantId: id });
  return row;
}

/** Aktive Varianten nicht archivierter Produkte mit Bestand <= threshold, knappste zuerst. */
export async function getLowStockVariants(threshold: number = 5): Promise<LowStockVariant[]> {
  const limit = parseInput(z.number().int().min(0).max(MAX_STOCK), threshold);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  const rows = await db
    .select({
      variantId: variants.id,
      productId: products.id,
      productSlug: products.slug,
      productName: productTranslations.name,
      productStatus: products.status,
      sku: variants.sku,
      title: variants.title,
      stock: variants.stock,
      allowBackorder: variants.allowBackorder,
      supplierId: products.supplierId,
      supplierSku: variants.supplierSku,
    })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(
      productTranslations,
      and(
        eq(productTranslations.productId, products.id),
        eq(productTranslations.locale, bestLocaleSql("product_translations", "product_id", products.id, defaultLocale, defaultLocale)),
      ),
    )
    .where(and(eq(variants.active, true), ne(products.status, "archived"), lte(variants.stock, limit)))
    .orderBy(asc(variants.stock), asc(variants.sku))
    .limit(1000);
  return rows.map((r) => ({ ...r, productName: r.productName ?? r.productSlug }));
}

/* ------------------------------------------------------------------ */
/* Produktlisten (Verwaltung)                                          */
/* ------------------------------------------------------------------ */

export async function adminListProducts(
  query: AdminProductListQuery = {},
): Promise<{ items: AdminProductListItem[]; total: number; page: number; pageSize: number }> {
  const q = parseInput(adminListSchema, query);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;

  const conditions: SQL[] = [];
  if (q.status) conditions.push(eq(products.status, q.status));
  if (q.supplierId) conditions.push(eq(products.supplierId, q.supplierId));
  if (q.categoryId) conditions.push(eq(products.categoryId, q.categoryId));
  for (const term of searchTerms(q.search)) {
    const pattern = likePattern(term);
    const nameMatch = db
      .select({ one: sql`1` })
      .from(productTranslations)
      .where(and(eq(productTranslations.productId, products.id), ilike(productTranslations.name, pattern)));
    const variantMatch = db
      .select({ one: sql`1` })
      .from(variants)
      .where(
        and(
          eq(variants.productId, products.id),
          or(ilike(variants.sku, pattern), ilike(variants.supplierSku, pattern), ilike(variants.ean, pattern)),
        ),
      );
    const cond = or(ilike(products.slug, pattern), ilike(products.brand, pattern), exists(nameMatch), exists(variantMatch));
    if (cond) conditions.push(cond);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const totalRows = await db.select({ n: count() }).from(products).where(where);
  const total = totalRows[0]?.n ?? 0;
  if (total === 0) return { items: [], total: 0, page: q.page, pageSize: q.pageSize };

  const rows = await db
    .select({
      id: products.id,
      slug: products.slug,
      status: products.status,
      name: productTranslations.name,
      brand: products.brand,
      featured: products.featured,
      categoryId: products.categoryId,
      supplierId: products.supplierId,
      supplierName: suppliers.name,
      createdAt: products.createdAt,
      updatedAt: products.updatedAt,
    })
    .from(products)
    .leftJoin(
      productTranslations,
      and(
        eq(productTranslations.productId, products.id),
        eq(productTranslations.locale, bestLocaleSql("product_translations", "product_id", products.id, defaultLocale, defaultLocale)),
      ),
    )
    .leftJoin(suppliers, eq(suppliers.id, products.supplierId))
    .where(where)
    .orderBy(desc(products.updatedAt), asc(products.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  if (rows.length === 0) return { items: [], total, page: q.page, pageSize: q.pageSize };

  const ids = rows.map((r) => r.id);
  const [variantRows, imageRows] = await Promise.all([
    db
      .select({ productId: variants.productId, active: variants.active, stock: variants.stock, priceCents: variants.priceCents })
      .from(variants)
      .where(inArray(variants.productId, ids)),
    db
      .select({ productId: productImages.productId, url: productImages.url })
      .from(productImages)
      .where(inArray(productImages.productId, ids))
      .orderBy(asc(productImages.position), asc(productImages.id)),
  ]);
  const stats = new Map<string, { variantCount: number; activeVariantCount: number; totalStock: number; minPriceCents: number | null }>();
  for (const v of variantRows) {
    const s = stats.get(v.productId) ?? { variantCount: 0, activeVariantCount: 0, totalStock: 0, minPriceCents: null };
    s.variantCount += 1;
    s.totalStock += Math.max(0, v.stock);
    if (v.active) {
      s.activeVariantCount += 1;
      s.minPriceCents = s.minPriceCents === null ? v.priceCents : Math.min(s.minPriceCents, v.priceCents);
    }
    stats.set(v.productId, s);
  }
  const firstImage = new Map<string, string>();
  for (const img of imageRows) if (!firstImage.has(img.productId)) firstImage.set(img.productId, img.url);

  const items: AdminProductListItem[] = rows.map((r) => {
    const s = stats.get(r.id);
    return {
      ...r,
      name: r.name ?? r.slug,
      imageUrl: firstImage.get(r.id) ?? null,
      variantCount: s?.variantCount ?? 0,
      activeVariantCount: s?.activeVariantCount ?? 0,
      totalStock: s?.totalStock ?? 0,
      minPriceCents: s?.minPriceCents ?? null,
    };
  });
  return { items, total, page: q.page, pageSize: q.pageSize };
}

/** Vollstaendige Produktsicht fuer die Verwaltung: alle Sprachen, Bilder, Varianten inkl. Einkaufspreis und Marge. */
export async function adminGetProduct(productId: string): Promise<AdminProduct | null> {
  const id = parseInput(uuidSchema, productId);
  const db = await getDb();
  const found = await db
    .select({ product: products, supplierName: suppliers.name })
    .from(products)
    .leftJoin(suppliers, eq(suppliers.id, products.supplierId))
    .where(eq(products.id, id))
    .limit(1);
  const row = found[0];
  if (!row) return null;
  const product = row.product;

  const [translationRows, imageRows, variantRows, hasOrders, netPrice] = await Promise.all([
    db.select().from(productTranslations).where(eq(productTranslations.productId, id)).orderBy(asc(productTranslations.locale)),
    db.select().from(productImages).where(eq(productImages.productId, id)).orderBy(asc(productImages.position), asc(productImages.id)),
    db.select().from(variants).where(eq(variants.productId, id)).orderBy(asc(variants.position), asc(variants.createdAt), asc(variants.id)),
    productHasOrders(db, id),
    netPriceResolver(product.vatClass),
  ]);

  return {
    id: product.id,
    slug: product.slug,
    status: product.status,
    categoryId: product.categoryId,
    supplierId: product.supplierId,
    supplierName: row.supplierName,
    brand: product.brand,
    vatClass: product.vatClass,
    hsCode: product.hsCode,
    originCountry: product.originCountry,
    featured: product.featured,
    hasOrders,
    translations: translationRows.map((t) => ({
      locale: t.locale as Locale,
      name: t.name,
      description: t.description,
      seoTitle: t.seoTitle,
      seoDescription: t.seoDescription,
    })),
    images: imageRows.map((i) => ({ id: i.id, url: i.url, alt: i.alt, position: i.position })),
    variants: variantRows.map((v) => toAdminVariant(v, netPrice)),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Kategorien                                                          */
/* ------------------------------------------------------------------ */

async function loadAdminCategories(db: DbOrTx, onlyId?: string): Promise<AdminCategory[]> {
  const rows = await db
    .select()
    .from(categories)
    .where(onlyId ? eq(categories.id, onlyId) : undefined)
    .orderBy(asc(categories.position), asc(categories.slug));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [translationRows, counts] = await Promise.all([
    db.select().from(categoryTranslations).where(inArray(categoryTranslations.categoryId, ids)).orderBy(asc(categoryTranslations.locale)),
    db
      .select({ categoryId: products.categoryId, n: count() })
      .from(products)
      .where(inArray(products.categoryId, ids))
      .groupBy(products.categoryId),
  ]);
  const productCount = new Map(counts.map((c) => [c.categoryId, c.n]));
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    parentId: r.parentId,
    position: r.position,
    imageUrl: r.imageUrl,
    active: r.active,
    productCount: productCount.get(r.id) ?? 0,
    translations: translationRows
      .filter((t) => t.categoryId === r.id)
      .map((t) => ({ locale: t.locale as Locale, name: t.name, description: t.description })),
    createdAt: r.createdAt,
  }));
}

async function loadAdminCategory(categoryId: string): Promise<AdminCategory> {
  const db = await getDb();
  const list = await loadAdminCategories(db, categoryId);
  const category = list[0];
  if (!category) throw new DomainError("category_not_found", `Kategorie ${categoryId} nicht gefunden`, { categoryId });
  return category;
}

/** Alle Kategorien (auch inaktive) mit allen Uebersetzungen und Produktanzahl. */
export async function adminListCategories(): Promise<AdminCategory[]> {
  const db = await getDb();
  return loadAdminCategories(db);
}

export async function createCategory(input: CreateCategoryInput): Promise<AdminCategory> {
  const data = parseInput(createCategorySchema, input);
  assertUniqueLocales(data.translations);
  const db = await getDb();
  const defaultLocale = (await getSettings()).shop.defaultLocale;
  const isExplicit = data.slug !== undefined;
  const nameSource = data.translations.find((t) => t.locale === defaultLocale) ?? data.translations[0];
  const base = data.slug !== undefined ? explicitSlug(data.slug) : slugify(nameSource?.name ?? "") || "category";

  for (let attempt = 0; attempt < SLUG_RETRIES; attempt++) {
    try {
      const categoryId = await db.transaction(async (tx) => {
        if (data.parentId) await requireCategory(tx, data.parentId);
        if (isExplicit && (await slugExists(tx, "category", base))) {
          throw new DomainError("slug_taken", `Slug "${base}" ist bereits vergeben`, { slug: base });
        }
        const slug = isExplicit ? base : await freeSlug(tx, "category", base);
        const inserted = await tx
          .insert(categories)
          .values({ slug, parentId: data.parentId ?? null, position: data.position, imageUrl: data.imageUrl ?? null, active: data.active })
          .returning({ id: categories.id });
        const id = inserted[0]?.id;
        if (!id) throw new Error("Kategorie konnte nicht angelegt werden");
        await tx
          .insert(categoryTranslations)
          .values(data.translations.map((t) => ({ categoryId: id, locale: t.locale, name: t.name, description: t.description ?? null })));
        return id;
      });
      return await loadAdminCategory(categoryId);
    } catch (error) {
      if (isUniqueViolation(error, "categories_slug_uq")) {
        if (isExplicit) throw new DomainError("slug_taken", `Slug "${base}" ist bereits vergeben`, { slug: base });
        continue;
      }
      throw error;
    }
  }
  throw new DomainError("slug_taken", `Kein freier Slug fuer "${base}" gefunden`, { slug: base });
}

export async function updateCategory(categoryId: string, patch: UpdateCategoryInput): Promise<AdminCategory> {
  const id = parseInput(uuidSchema, categoryId);
  const data = parseInput(updateCategorySchema, patch);
  const slug = data.slug !== undefined ? explicitSlug(data.slug) : undefined;
  const db = await getDb();
  try {
    await db.transaction(async (tx) => {
      await requireCategory(tx, id);
      if (data.parentId) {
        // Zyklus verhindern: die neue Elternkategorie darf weder die Kategorie selbst noch einer ihrer Nachfahren sein.
        const all = await tx.select({ id: categories.id, parentId: categories.parentId }).from(categories);
        const parentOf = new Map(all.map((c) => [c.id, c.parentId]));
        if (!parentOf.has(data.parentId)) {
          throw new DomainError("category_not_found", `Kategorie ${data.parentId} nicht gefunden`, { categoryId: data.parentId });
        }
        const seen = new Set<string>();
        let cursor: string | null | undefined = data.parentId;
        while (cursor && !seen.has(cursor)) {
          if (cursor === id) throw new DomainError("category_cycle", "Eine Kategorie kann nicht ihre eigene Unterkategorie sein", { categoryId: id });
          seen.add(cursor);
          cursor = parentOf.get(cursor);
        }
      }
      if (slug !== undefined && (await slugExists(tx, "category", slug, id))) {
        throw new DomainError("slug_taken", `Slug "${slug}" ist bereits vergeben`, { slug });
      }
      const changes = { slug, parentId: data.parentId, position: data.position, imageUrl: data.imageUrl, active: data.active };
      if (Object.values(changes).some((v) => v !== undefined)) {
        await tx.update(categories).set(changes).where(eq(categories.id, id));
      }
    });
  } catch (error) {
    if (isUniqueViolation(error, "categories_slug_uq")) throw new DomainError("slug_taken", `Slug "${slug ?? ""}" ist bereits vergeben`, { slug });
    throw error;
  }
  return loadAdminCategory(id);
}

/** Loescht eine Kategorie ohne Unterkategorien; zugeordnete Produkte verlieren die Zuordnung (bleiben erhalten). */
export async function deleteCategory(categoryId: string): Promise<void> {
  const id = parseInput(uuidSchema, categoryId);
  const db = await getDb();
  try {
    await db.transaction(async (tx) => {
      await requireCategory(tx, id);
      const children = await tx.select({ id: categories.id }).from(categories).where(eq(categories.parentId, id)).limit(1);
      if (children.length > 0) {
        throw new DomainError("category_has_children", "Kategorie hat Unterkategorien; diese zuerst verschieben oder loeschen", { categoryId: id });
      }
      await tx.delete(categories).where(eq(categories.id, id));
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new DomainError("category_in_use", "Kategorie wird noch verwendet", { categoryId: id });
    throw error;
  }
}

export async function upsertCategoryTranslation(categoryId: string, translation: CategoryTranslationInput): Promise<void> {
  const id = parseInput(uuidSchema, categoryId);
  const data = parseInput(categoryTranslationSchema, translation);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await requireCategory(tx, id);
    const values = { name: data.name, description: data.description ?? null };
    await tx
      .insert(categoryTranslations)
      .values({ categoryId: id, locale: data.locale, ...values })
      .onConflictDoUpdate({ target: [categoryTranslations.categoryId, categoryTranslations.locale], set: values });
  });
}
