import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { jobs, productCandidates, products, supplierSyncRuns, suppliers, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { importFeedFromText } from "./import";

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

async function supplierWithKnownVariant(createMissing: boolean) {
  const [supplier] = await db
    .insert(suppliers)
    .values({
      code: "CSV1",
      name: "CSV Lieferant",
      type: "csv_feed",
      feedMapping: { delimiter: ";", fields: { supplierSku: "sku", name: "name", costCents: "cost", stock: "qty", ean: "ean" }, createMissing },
    })
    .returning();
  const [product] = await db.insert(products).values({ slug: "bekannt", supplierId: supplier!.id }).returning({ id: products.id });
  await db.insert(variants).values({ productId: product!.id, sku: "SHOP-1", priceCents: 2990, costCents: 1000, stock: 0, supplierSku: "K-1" });
  return supplier!;
}

const CSV = ["sku;name;cost;qty;ean", "K-1;Bekannt;1100;4;", "N-1;Neue Lampe;1500;7;4006381333931", "N-2;;900;1;"].join("\n");

describe("Feed-Import -> Product Finder", () => {
  it("unbekannte Artikel (createMissing=false) werden in derselben Transaktion Kandidaten; finder.rescore wird eingereiht", async () => {
    const supplier = await supplierWithKnownVariant(false);
    const { runId } = await importFeedFromText(supplier.id, CSV, "csv");

    const [run] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, runId));
    expect(run?.status).toBe("succeeded");
    expect(run?.stats).toMatchObject({ read: 3, updated: 1, created: 0, skipped: 2 });

    const candidates = await db.select().from(productCandidates).where(eq(productCandidates.supplierId, supplier.id));
    // N-2 ohne Bezeichnung wird vom Product Finder uebersprungen; der bekannte Artikel K-1 nie.
    expect(candidates.map((c) => c.supplierSku)).toEqual(["N-1"]);
    expect(candidates[0]).toMatchObject({ title: "Neue Lampe", costCents: 1500, stock: 7, ean: "4006381333931", status: "new" });
    expect((await db.select().from(jobs).where(eq(jobs.type, "finder.rescore"))).map((j) => j.payload)).toEqual([{ supplierId: supplier.id }]);

    // Erneuter Import: idempotent je Lieferant + Artikelnummer.
    await importFeedFromText(supplier.id, CSV, "csv");
    expect(await db.select().from(productCandidates).where(eq(productCandidates.supplierId, supplier.id))).toHaveLength(1);
  });

  it("mit createMissing werden Artikel als Entwurf angelegt und nicht zusaetzlich Kandidaten", async () => {
    const supplier = await supplierWithKnownVariant(true);
    await importFeedFromText(supplier.id, CSV, "csv");
    expect(await db.select().from(variants).where(eq(variants.supplierSku, "N-1"))).toHaveLength(1);
    // N-2 scheitert an der fehlenden Bezeichnung (Entwurf nicht angelegt) und wird dem Finder angeboten, der es mangels Namen verwirft.
    expect(await db.select().from(productCandidates).where(eq(productCandidates.supplierId, supplier.id))).toHaveLength(0);
  });
});
