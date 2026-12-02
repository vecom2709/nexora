import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { priceHistory, products, suppliers, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";

vi.mock("@/server/tax", () => ({
  getVatRate: vi.fn(async () => 2200),
}));

import { importFeedFromText } from "./import";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

const historyOf = async (variantId: string) =>
  (await db.select().from(priceHistory).where(eq(priceHistory.variantId, variantId)).orderBy(asc(priceHistory.validFrom))).map((h) => ({
    priceCents: h.priceCents,
    source: h.source,
  }));

describe("Feed-Import -> Preis-Historie (Omnibus)", () => {
  it("schreibt bei geaendertem Verkaufspreis und bei neu angelegten Artikeln je einen Eintrag (source feed), sonst keinen", async () => {
    const [supplier] = await db
      .insert(suppliers)
      .values({
        code: "PH1",
        name: "Preis Lieferant",
        type: "csv_feed",
        feedMapping: { delimiter: ";", fields: { supplierSku: "sku", name: "name", costCents: "cost", stock: "qty" }, markupBp: 5000, createMissing: true },
      })
      .returning();
    const [product] = await db.insert(products).values({ slug: "bekannt", supplierId: supplier!.id }).returning({ id: products.id });
    const [known] = await db
      .insert(variants)
      .values({ productId: product!.id, sku: "SHOP-1", priceCents: 1, costCents: 1000, stock: 0, supplierSku: "K-1" })
      .returning({ id: variants.id });

    const csv = ["sku;name;cost;qty", "K-1;Bekannt;1000;4", "N-1;Neue Lampe;1500;7"].join("\n");
    await importFeedFromText(supplier!.id, csv, "csv");

    const knownRow = (await db.select().from(variants).where(eq(variants.id, known!.id)))[0]!;
    expect(knownRow.priceCents).not.toBe(1);
    expect(await historyOf(known!.id)).toEqual([{ priceCents: knownRow.priceCents, source: "feed" }]);

    const created = (await db.select().from(variants).where(eq(variants.supplierSku, "N-1")))[0]!;
    expect(await historyOf(created.id)).toEqual([{ priceCents: created.priceCents, source: "feed" }]);

    // Gleicher Feed erneut (nur Bestand geaendert): kein weiterer Eintrag.
    await importFeedFromText(supplier!.id, csv.replace("K-1;Bekannt;1000;4", "K-1;Bekannt;1000;9"), "csv");
    expect(await historyOf(known!.id)).toHaveLength(1);
    expect(await historyOf(created.id)).toHaveLength(1);
  });
});
