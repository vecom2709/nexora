/**
 * Testdaten fuer die Module pricing, finder, compliance und publisher (nur in *.test.ts verwenden).
 * Legt echte Zeilen in der Test-Datenbank an (createTestDb), keine Mocks.
 */
import { randomUUID } from "node:crypto";
import type { Db } from "@/db";
import { categories, categoryTranslations, productImages, productTranslations, products, suppliers, variants } from "@/db/schema";

export async function seedSupplier(db: Db, overrides: Partial<typeof suppliers.$inferInsert> = {}): Promise<string> {
  const code = overrides.code ?? `S${randomUUID().slice(0, 6).toUpperCase()}`;
  const [row] = await db
    .insert(suppliers)
    .values({ code, name: overrides.name ?? `Lieferant ${code}`, ...overrides })
    .returning({ id: suppliers.id });
  return row!.id;
}

export async function seedCategory(db: Db, slug: string, opts: { parentId?: string | null; name?: string } = {}): Promise<string> {
  const [row] = await db
    .insert(categories)
    .values({ slug, parentId: opts.parentId ?? null })
    .returning({ id: categories.id });
  await db.insert(categoryTranslations).values({ categoryId: row!.id, locale: "it", name: opts.name ?? slug });
  return row!.id;
}

export type SeedProductOptions = {
  supplierId?: string | null;
  categoryId?: string | null;
  status?: "draft" | "active" | "archived";
  brand?: string | null;
  variants?: { sku?: string; priceCents: number; costCents: number; stock?: number; weightGrams?: number; active?: boolean; options?: Record<string, string> }[];
  translations?: { locale: string; name: string; description?: string; safetyWarnings?: string | null; seoTitle?: string | null }[];
  images?: string[];
  gpsr?: Partial<Pick<typeof products.$inferInsert, "manufacturerName" | "manufacturerAddress" | "manufacturerEmail" | "euResponsibleName" | "euResponsibleAddress" | "euResponsibleEmail" | "ceMarking" | "safetyDocUrl">>;
};

export async function seedProduct(db: Db, opts: SeedProductOptions = {}): Promise<{ productId: string; variantIds: string[] }> {
  const [product] = await db
    .insert(products)
    .values({
      slug: `p-${randomUUID().slice(0, 12)}`,
      status: opts.status ?? "draft",
      supplierId: opts.supplierId ?? null,
      categoryId: opts.categoryId ?? null,
      brand: opts.brand ?? null,
      ...opts.gpsr,
    })
    .returning({ id: products.id });
  const productId = product!.id;
  const translations = opts.translations ?? [{ locale: "it", name: "Prodotto di prova", description: "Descrizione" }];
  await db.insert(productTranslations).values(
    translations.map((t) => ({
      productId,
      locale: t.locale,
      name: t.name,
      description: t.description ?? "",
      safetyWarnings: t.safetyWarnings ?? null,
      seoTitle: t.seoTitle ?? null,
    })),
  );
  if (opts.images && opts.images.length > 0) {
    await db.insert(productImages).values(opts.images.map((url, position) => ({ productId, url, position })));
  }
  const variantIds: string[] = [];
  for (const [index, v] of (opts.variants ?? [{ priceCents: 2990, costCents: 1000 }]).entries()) {
    const [row] = await db
      .insert(variants)
      .values({
        productId,
        sku: v.sku ?? `SKU-${randomUUID().slice(0, 10)}`,
        priceCents: v.priceCents,
        costCents: v.costCents,
        stock: v.stock ?? 10,
        weightGrams: v.weightGrams ?? 500,
        active: v.active ?? true,
        options: v.options ?? {},
        position: index,
      })
      .returning({ id: variants.id });
    variantIds.push(row!.id);
  }
  return { productId, variantIds };
}

/** Vollstaendige GPSR-Angaben eines Herstellers in der EU. */
export const EU_GPSR = {
  manufacturerName: "Fabbrica Esempio S.r.l.",
  manufacturerAddress: "Via Roma 1, 20121 Milano, Italia",
  manufacturerEmail: "sicurezza@fabbrica.example",
} as const;
