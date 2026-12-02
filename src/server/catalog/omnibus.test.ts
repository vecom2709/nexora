import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { priceHistory, products, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { computeLowestPriorPrice, displayableCompareAtCents, lowestPriceLast30Days, OMNIBUS_WINDOW_DAYS, type PriceHistoryPoint } from "./omnibus";

vi.mock("@/server/tax", () => ({
  getVatRate: vi.fn(async () => 2200),
}));

import { createProduct, createVariant, getProductBySlug, getVariantsByIds, listProducts, setProductStatus, updateVariant } from "./index";

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-01-01T00:00:00Z");
const day = (n: number) => new Date(T0.getTime() + n * DAY);
const point = (n: number, priceCents: number): PriceHistoryPoint => ({ validFrom: day(n), priceCents });

describe("computeLowestPriorPrice", () => {
  it("ohne Historie oder bei abweichendem aktuellem Preis: nicht belegt", () => {
    expect(computeLowestPriorPrice([], 1000, day(50))).toBeNull();
    expect(computeLowestPriorPrice([point(0, 5000)], 4000, day(50))).toBeNull();
  });

  it("Tiefstpreis der 30 Tage vor Beginn der Ermaessigung", () => {
    expect(OMNIBUS_WINDOW_DAYS).toBe(30);
    expect(computeLowestPriorPrice([point(0, 5000), point(40, 4000)], 4000, day(45))).toBe(5000);
    // Zwischenzeitlich niedrigerer Preis im Fenster [15, 45) zaehlt.
    expect(computeLowestPriorPrice([point(0, 5000), point(20, 4500), point(30, 5000), point(45, 4000)], 4000, day(50))).toBe(4500);
    // Preis vor dem Fenster (Tag 5) zaehlt nicht mehr, wohl aber der bei Fensterbeginn gueltige.
    expect(computeLowestPriorPrice([point(0, 3000), point(5, 6000), point(45, 4000)], 4000, day(50))).toBe(6000);
    // Gestaffelte Senkung: Fenster vor der letzten Senkung enthaelt die erste Stufe.
    expect(computeLowestPriorPrice([point(0, 5000), point(40, 4500), point(42, 4000)], 4000, day(43))).toBe(4500);
    // Doppelte Eintraege mit gleichem Preis verschieben den Beginn nicht.
    expect(computeLowestPriorPrice([point(0, 5000), point(40, 4000), point(44, 4000)], 4000, day(45))).toBe(5000);
  });

  it("Erstbefuellung: ohne volle 30 Tage Historie vor der Senkung nicht belegt", () => {
    expect(computeLowestPriorPrice([point(0, 5000), point(20, 4000)], 4000, day(60))).toBeNull();
    expect(computeLowestPriorPrice([point(0, 5000), point(29, 4000)], 4000, day(60))).toBeNull();
    expect(computeLowestPriorPrice([point(0, 5000), point(30, 4000)], 4000, day(60))).toBe(5000);
  });

  it("ohne Ermaessigung gilt das Fenster vor now (Tiefstpreis nicht ueber dem aktuellen Preis)", () => {
    expect(computeLowestPriorPrice([point(0, 4000), point(40, 5000)], 5000, day(50))).toBe(4000);
    expect(computeLowestPriorPrice([point(0, 4000)], 4000, day(10))).toBeNull();
    // Eintraege nach now werden ignoriert.
    expect(computeLowestPriorPrice([point(0, 5000), point(40, 4000), point(60, 3000)], 4000, day(45))).toBe(5000);
  });
});

describe("displayableCompareAtCents", () => {
  it("zeigt nur den belegten Tiefstpreis, wenn der Streichpreis ihm entspricht und ueber dem Preis liegt", () => {
    expect(displayableCompareAtCents({ priceCents: 1990, compareAtCents: 2490 }, 2490)).toBe(2490);
    expect(displayableCompareAtCents({ priceCents: 1990, compareAtCents: 4990 }, 2490)).toBeNull();
    expect(displayableCompareAtCents({ priceCents: 1990, compareAtCents: 4990 })).toBeNull();
    expect(displayableCompareAtCents({ priceCents: 1990, compareAtCents: 4990 }, null)).toBeNull();
    expect(displayableCompareAtCents({ priceCents: 1990, compareAtCents: null }, 2490)).toBeNull();
    expect(displayableCompareAtCents({ priceCents: 2490, compareAtCents: 2490 }, 2490)).toBeNull();
  });
});

describe("Preis-Historie und Streichpreis im Shop", () => {
  let db: Db;
  let sku = 0;
  const nextSku = () => `OMNI-${++sku}`;

  beforeAll(async () => {
    db = await createTestDb();
  });
  beforeEach(async () => {
    await db.delete(products);
  });
  afterAll(async () => {
    await closeDb();
  });

  const historyOf = async (variantId: string) =>
    (await db.select().from(priceHistory).where(eq(priceHistory.variantId, variantId)).orderBy(asc(priceHistory.validFrom))).map((h) => ({
      priceCents: h.priceCents,
      source: h.source,
    }));

  /** Aktives Produkt mit einer Variante; Historie wird um `ageDays` zurueckdatiert. */
  async function productWithHistory(priceCents: number, ageDays: number) {
    const created = await createProduct({ translations: [{ locale: "it", name: `Prodotto ${sku}`, description: "Descrizione" }], variants: [{ sku: nextSku(), priceCents, stock: 5 }] });
    await setProductStatus(created.id, "active");
    // Sichtbarkeit (GPSR) ist hier nicht Gegenstand: als compliance-geprueft markieren.
    await db.update(products).set({ complianceStatus: "ok" }).where(eq(products.id, created.id));
    const variantId = created.variants[0]!.id;
    await db
      .update(priceHistory)
      .set({ validFrom: new Date(Date.now() - ageDays * DAY) })
      .where(eq(priceHistory.variantId, variantId));
    return { productId: created.id, slug: created.slug, variantId };
  }

  it("schreibt beim Anlegen und nur bei echter Preisaenderung einen Eintrag (source admin)", async () => {
    const created = await createProduct({ translations: [{ locale: "it", name: "Lampada" }], variants: [{ sku: nextSku(), priceCents: 2500 }] });
    const variantId = created.variants[0]!.id;
    expect(await historyOf(variantId)).toEqual([{ priceCents: 2500, source: "admin" }]);

    await updateVariant(variantId, { title: "Grande" });
    await updateVariant(variantId, { priceCents: 2500 });
    expect(await historyOf(variantId)).toHaveLength(1);

    await updateVariant(variantId, { priceCents: 2200 });
    expect(await historyOf(variantId)).toEqual([
      { priceCents: 2500, source: "admin" },
      { priceCents: 2200, source: "admin" },
    ]);

    const added = await createVariant(created.id, { sku: nextSku(), priceCents: 1800 });
    expect(await historyOf(added.id)).toEqual([{ priceCents: 1800, source: "admin" }]);
  });

  it("zeigt den belegten 30-Tage-Tiefstpreis als Streichpreis und fuehrt das Produkt unter Angebote", async () => {
    const { productId, slug, variantId } = await productWithHistory(5000, 60);
    await updateVariant(variantId, { priceCents: 4000, compareAtCents: 5000 });

    expect((await lowestPriceLast30Days([variantId])).get(variantId)).toBe(5000);
    const sale = await listProducts({ locale: "it", onSale: true });
    expect(sale.items.map((p) => p.id)).toEqual([productId]);
    expect(sale.items[0]).toMatchObject({ fromPriceCents: 4000, compareAtCents: 5000 });
    const detail = await getProductBySlug(slug, "it");
    expect(detail?.compareAtCents).toBe(5000);
    expect(detail?.variants[0]?.compareAtCents).toBe(5000);
    expect((await getVariantsByIds([variantId], "it"))[0]?.compareAtCents).toBe(5000);
  });

  it("frei eingegebener Streichpreis ungleich dem Tiefstpreis wird nicht gezeigt", async () => {
    const { slug, variantId } = await productWithHistory(5000, 60);
    await updateVariant(variantId, { priceCents: 4000, compareAtCents: 5900 });
    expect((await listProducts({ locale: "it", onSale: true })).total).toBe(0);
    expect((await getProductBySlug(slug, "it"))?.compareAtCents).toBeNull();
  });

  it("ohne volle 30 Tage Historie vor der Senkung (z. B. kurz nach der Erstbefuellung): kein Streichpreis", async () => {
    const { slug, variantId } = await productWithHistory(5000, 10);
    await updateVariant(variantId, { priceCents: 4000, compareAtCents: 5000 });
    expect(await lowestPriceLast30Days([variantId])).toEqual(new Map());
    expect((await listProducts({ locale: "it", onSale: true })).total).toBe(0);
    expect((await getProductBySlug(slug, "it"))?.compareAtCents).toBeNull();
  });

  it("Preisaenderung ohne Historie (Historie veraltet): nichts belegt", async () => {
    const { slug, variantId } = await productWithHistory(5000, 60);
    await db.update(variants).set({ priceCents: 4000, compareAtCents: 5000 }).where(eq(variants.id, variantId));
    expect((await getProductBySlug(slug, "it"))?.compareAtCents).toBeNull();
    expect((await listProducts({ locale: "it", onSale: true })).total).toBe(0);
  });
});
