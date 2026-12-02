import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { jobs, productCandidates, productImages, productTranslations, products, settings as settingsTable, suppliers, variants } from "@/db/schema";
import { createPricingRule, setSupplierTerms } from "@/server/pricing";
import { seedCategory, seedProduct, seedSupplier } from "@/server/pricing/test-helpers";
import { coverageOf, importCandidate, listCandidates, rescoreCandidates, resolveCategoryHint, scoreCandidate, setCandidateStatus, upsertCandidatesFromFeed, type ScoreInput } from "./index";

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  await db.delete(productCandidates);
  await db.delete(products);
  await db.delete(suppliers);
  await db.delete(settingsTable);
  await db.delete(jobs);
});

describe("Opportunity Score (rein)", () => {
  const full: ScoreInput = {
    landedCostCents: 1000,
    referencePriceCents: 2000,
    referenceSource: "supplier_rrp",
    deliveryDaysMin: 1,
    deliveryDaysMax: 2,
    warehouseCountry: "DE",
    warehouseInEu: true,
    stock: 100,
    imageCount: 2,
    imageRights: "supplier_licensed",
    data: { brand: true, ean: true, manufacturerName: true, manufacturerContact: true, safetyInfo: true },
    categoryUnitsSold90d: 50,
  };

  it("Marktdaten ohne Quelle sind immer unbekannt und gehen nicht als Wert ein", () => {
    const { score, breakdown, coverage } = scoreCandidate(full);
    expect(breakdown.unknown).toEqual(["searchTrend", "competition", "returnRate"]);
    expect(breakdown.factors.find((f) => f.key === "searchTrend")).toMatchObject({ weight: 8, value: null });
    expect(coverage).toBe(80);
    // Alle bekannten Faktoren auf 100 -> Score 100 (keine Verwaesserung durch erfundene Nullwerte)
    expect(score).toBe(100);
    expect(coverageOf(breakdown)).toBe(80);
  });

  it("bewertet nachvollziehbar und weist fehlende Daten aus", () => {
    const { score, breakdown } = scoreCandidate({
      ...full,
      landedCostCents: 1500,
      deliveryDaysMax: 15,
      warehouseCountry: "CN",
      warehouseInEu: false,
      stock: null,
      imageRights: "unknown",
    });
    const value = (key: string) => breakdown.factors.find((f) => f.key === key)?.value;
    expect(value("margin")).toBe(50); // 25 % Rohmarge
    expect(value("deliveryTime")).toBe(0);
    expect(value("euWarehouse")).toBe(0);
    expect(value("stock")).toBeNull();
    expect(value("imageRights")).toBeNull();
    expect(breakdown.unknown).toEqual(expect.arrayContaining(["stock", "imageRights"]));
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(100);
  });

  it("zu geringe Abdeckung: kein Score statt geschaetzter Zahl", () => {
    const { score } = scoreCandidate({
      ...full,
      landedCostCents: null,
      deliveryDaysMin: null,
      deliveryDaysMax: null,
      warehouseInEu: null,
      warehouseCountry: null,
      stock: null,
      imageRights: "unknown",
      categoryUnitsSold90d: null,
    });
    expect(score).toBeNull();
  });
});

describe("Kandidaten aus Feeds", () => {
  it("erfasst nicht importierte Artikel idempotent, ueberspringt Katalogartikel und behaelt den Status", async () => {
    const supplierId = await seedSupplier(db);
    const { variantIds } = await seedProduct(db, { supplierId });
    await db.update(variants).set({ supplierSku: "IN-KATALOG" }).where(eq(variants.id, variantIds[0]!));

    const first = await upsertCandidatesFromFeed(supplierId, [
      { supplierSku: "A1", name: "Lampada LED", costCents: 800, stock: 40, ean: "4006381333931", imageUrl: "https://cdn.example/a1.jpg", brand: "Lumo", category: "Casa > Illuminazione" },
      { supplierSku: "A2", name: "Cavo USB-C", costCents: 150, stock: 0, imageUrl: "http://unsicher.example/x.jpg", warehouseCountry: "de", deliveryDaysMin: 3, deliveryDaysMax: 1 },
      { supplierSku: "IN-KATALOG", name: "Schon da", costCents: 100 },
      { supplierSku: "A3", name: null, costCents: 100 },
      { supplierSku: "A1", name: "Doppelt", costCents: 1 },
    ]);
    expect(first).toMatchObject({ inserted: 2, updated: 0, skipped: 3 });
    const rows = await db.select().from(productCandidates);
    const a2 = rows.find((r) => r.supplierSku === "A2")!;
    expect(a2.imageUrls).toEqual([]); // nur https
    expect(a2.warehouseCountry).toBe("DE");
    expect(a2.deliveryDaysMax).toBe(3); // Max nie unter Min
    expect(await db.select().from(jobs).where(eq(jobs.type, "finder.rescore"))).toHaveLength(1);

    await setCandidateStatus(rows.find((r) => r.supplierSku === "A1")!.id, "rejected");
    const second = await upsertCandidatesFromFeed(supplierId, [{ supplierSku: "A1", name: "Lampada LED 2", costCents: 750 }], { now: new Date(Date.now() + 120_000) });
    expect(second).toMatchObject({ inserted: 0, updated: 1 });
    const a1 = (await db.select().from(productCandidates).where(eq(productCandidates.supplierSku, "A1")))[0]!;
    expect(a1).toMatchObject({ title: "Lampada LED 2", costCents: 750, status: "rejected" });
  });

  it("laeuft innerhalb der Transaktion des Aufrufers", async () => {
    const supplierId = await seedSupplier(db);
    await db.transaction(async (tx) => {
      await upsertCandidatesFromFeed(supplierId, [{ supplierSku: "T1", name: "Nel tx", costCents: 100 }], { tx });
    });
    expect(await db.select().from(productCandidates)).toHaveLength(1);
  });

  it("bewertet mit eigenen Kategorie-Daten und Lieferantenkonditionen, listet und filtert", async () => {
    const supplierId = await seedSupplier(db, { name: "Grossist" });
    const cat = await seedCategory(db, "illuminazione", { name: "Illuminazione" });
    await setSupplierTerms({ supplierId, currency: "EUR", shippingCents: 200, feeCents: 0 });
    await upsertCandidatesFromFeed(supplierId, [
      { supplierSku: "B1", name: "Lampada", costCents: 800, stock: 50, imageUrl: "https://cdn.example/b1.jpg", category: "Casa > Illuminazione", warehouseCountry: "IT", deliveryDaysMax: 2, retailPriceCents: 2500, imageRights: "supplier_licensed" },
      { supplierSku: "B2", name: "Senza dati" },
    ]);
    const result = await rescoreCandidates({ supplierId });
    expect(result).toEqual({ scored: 1, skipped: 1 });
    const list = await listCandidates({ sort: "score" });
    expect(list.total).toBe(2);
    expect(list.items[0]!.supplierSku).toBe("B1");
    expect(list.items[0]!.supplierName).toBe("Grossist");
    expect(list.items[0]!.score).not.toBeNull();
    expect(list.items[0]!.unknownFactors).toEqual(expect.arrayContaining(["searchTrend", "competition", "returnRate"]));
    const categoryFactor = list.items[0]!.scoreBreakdown!.factors.find((f) => f.key === "categorySales");
    expect(categoryFactor).toMatchObject({ value: 0, note: "0" }); // Kategorie gefunden, noch keine Verkaeufe
    expect(list.items[1]!.score).toBeNull();
    expect((await listCandidates({ minScore: 1 })).total).toBe(1);
    expect((await listCandidates({ search: "lamp" })).total).toBe(1);
    expect(resolveCategoryHint(new Map([["illuminazione", cat]]), "Casa > Illuminazione")).toBe(cat);
  });
});

describe("Uebernahme als Produktentwurf", () => {
  it("legt Entwurf mit Lieferantentexten, Bild, Variante und empfohlenem Preis an; doppelt -> Fehler", async () => {
    const supplierId = await seedSupplier(db, { code: "GRO" });
    await setSupplierTerms({ supplierId, currency: "EUR", shippingCents: 200, feeCents: 0 });
    await createPricingRule({
      name: null,
      scope: "global",
      categoryId: null,
      minProfitCents: 300,
      minMarginBp: null,
      maxPriceCents: null,
      targetMarginBp: 3000,
      rounding: "x90",
      paymentFeeBp: 150,
      paymentFeeFixedCents: 25,
      returnRateBp: 0,
      adCostBp: 0,
      otherCostBp: 0,
      autoAdjust: false,
      autoDeactivate: false,
      priority: 0,
      active: true,
      notes: null,
    });
    await upsertCandidatesFromFeed(supplierId, [
      {
        supplierSku: "C-1",
        name: "Bollitore elettrico",
        description: "Testo del fornitore",
        costCents: 1200,
        stock: 7,
        ean: "4006381333931",
        brand: "Casa",
        imageUrls: ["https://cdn.example/c1.jpg", "https://cdn.example/c2.jpg"],
        manufacturerName: "Casa GmbH",
        manufacturerAddress: "Hauptstr. 1, 10115 Berlin, Deutschland",
        manufacturerEmail: "info@casa.example",
        weightGrams: 900,
      },
    ]);
    const candidate = (await db.select().from(productCandidates))[0]!;
    const actorId = "00000000-0000-4000-8000-000000000001";
    const { productId } = await importCandidate(candidate.id, { actorId });

    const product = (await db.select().from(products).where(eq(products.id, productId)))[0]!;
    expect(product).toMatchObject({ status: "draft", approvalState: "none", supplierId, brand: "Casa", manufacturerName: "Casa GmbH" });
    expect(product.complianceCheckedAt).not.toBeNull();
    const translation = (await db.select().from(productTranslations).where(eq(productTranslations.productId, productId)))[0]!;
    expect(translation).toMatchObject({ locale: "it", name: "Bollitore elettrico", description: "Testo del fornitore" });
    expect(await db.select().from(productImages).where(eq(productImages.productId, productId))).toHaveLength(2);
    const variant = (await db.select().from(variants).where(eq(variants.productId, productId)))[0]!;
    expect(variant).toMatchObject({ sku: "GRO-C-1", costCents: 1200, stock: 7, supplierSku: "C-1", weightGrams: 900 });
    expect(variant.priceCents % 100).toBe(90);
    const after = (await db.select().from(productCandidates).where(eq(productCandidates.id, candidate.id)))[0]!;
    expect(after).toMatchObject({ status: "imported", importedProductId: productId });

    await expect(importCandidate(candidate.id, { actorId })).rejects.toMatchObject({ code: "candidate_already_imported" });
    await expect(setCandidateStatus(candidate.id, "new")).rejects.toMatchObject({ code: "candidate_already_imported" });
  });

  it("ohne Preisregel: Preis 0 (noch kein Preis) statt erfundenem Aufschlag; verworfen -> nicht uebernehmbar", async () => {
    const supplierId = await seedSupplier(db);
    await upsertCandidatesFromFeed(supplierId, [
      { supplierSku: "D1", name: "Articolo", costCents: 500 },
      { supplierSku: "D2", name: "Scartato", costCents: 500 },
    ]);
    const rows = await db.select().from(productCandidates);
    const { productId } = await importCandidate(rows.find((r) => r.supplierSku === "D1")!.id, { actorId: "00000000-0000-4000-8000-000000000001" });
    const variant = (await db.select().from(variants).where(eq(variants.productId, productId)))[0]!;
    expect(variant.priceCents).toBe(0);
    const d2 = rows.find((r) => r.supplierSku === "D2")!;
    await setCandidateStatus(d2.id, "rejected");
    await expect(importCandidate(d2.id, { actorId: "00000000-0000-4000-8000-000000000001" })).rejects.toMatchObject({ code: "candidate_not_importable" });
    await expect(importCandidate("00000000-0000-4000-8000-000000000000", { actorId: "x" })).rejects.toMatchObject({ code: "candidate_not_found" });
  });
});
