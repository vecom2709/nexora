import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  categories,
  categoryTranslations,
  orderItems,
  orders,
  productReviews,
  productTranslations,
  products,
  suppliers,
  users,
  variants,
} from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { isPurchasableProduct } from "@/server/checkout/visibility";

vi.mock("@/server/tax", () => ({ getVatRate: vi.fn(async () => 2200) }));

import {
  getCompareItems,
  getListingFacets,
  getProductBySlug,
  getProductShopDetails,
  getProductSummariesByIds,
  getVariantsByIds,
  isShopVisible,
  listBestsellers,
  listProducts,
  listRelatedProducts,
  optionFacets,
  reserveStock,
  searchProducts,
} from "./index";
import { attributesFromVariants } from "./compare";
import { boundedLevenshtein, buildVocabulary, suggestCorrection, tokenize } from "./fuzzy";

let counter = 0;

type ProductSeed = {
  name?: string;
  description?: string;
  locale?: string;
  brand?: string | null;
  categoryId?: string | null;
  supplierId?: string | null;
  status?: "draft" | "active" | "archived";
  complianceStatus?: "ok" | "missing" | "blocked";
  approvalState?: "none" | "pending" | "approved" | "rejected";
  createdAt?: Date;
  variants?: { priceCents: number; compareAtCents?: number | null; stock?: number; allowBackorder?: boolean; options?: Record<string, string>; sku?: string; active?: boolean }[];
  extra?: Partial<typeof products.$inferInsert>;
  translationExtra?: Partial<typeof productTranslations.$inferInsert>;
};

async function seedProduct(seed: ProductSeed = {}): Promise<{ id: string; slug: string; variantIds: string[] }> {
  const db = await getDb();
  counter += 1;
  const slug = `prodotto-${counter}`;
  const inserted = await db
    .insert(products)
    .values({
      slug,
      status: seed.status ?? "active",
      complianceStatus: seed.complianceStatus ?? "ok",
      approvalState: seed.approvalState ?? "none",
      brand: seed.brand ?? null,
      categoryId: seed.categoryId ?? null,
      supplierId: seed.supplierId ?? null,
      createdAt: seed.createdAt ?? new Date(Date.UTC(2026, 0, 1, 0, counter)),
      ...seed.extra,
    })
    .returning({ id: products.id });
  const id = inserted[0]!.id;
  await db.insert(productTranslations).values({
    productId: id,
    locale: seed.locale ?? "it",
    name: seed.name ?? `Prodotto ${counter}`,
    description: seed.description ?? "",
    ...seed.translationExtra,
  });
  const variantIds: string[] = [];
  for (const [index, v] of (seed.variants ?? [{ priceCents: 1000 }]).entries()) {
    const row = await db
      .insert(variants)
      .values({
        productId: id,
        sku: v.sku ?? `SKU-${counter}-${index}`,
        priceCents: v.priceCents,
        compareAtCents: v.compareAtCents ?? null,
        stock: v.stock ?? 5,
        allowBackorder: v.allowBackorder ?? false,
        options: v.options ?? {},
        active: v.active ?? true,
        position: index,
      })
      .returning({ id: variants.id });
    variantIds.push(row[0]!.id);
  }
  return { id, slug, variantIds };
}

async function seedCategory(slug: string, name: string): Promise<string> {
  const db = await getDb();
  const row = await db.insert(categories).values({ slug }).returning({ id: categories.id });
  await db.insert(categoryTranslations).values({ categoryId: row[0]!.id, locale: "it", name });
  return row[0]!.id;
}

async function seedSupplier(leadTimeDays: number): Promise<string> {
  const db = await getDb();
  counter += 1;
  const row = await db.insert(suppliers).values({ code: `SUP-${counter}`, name: `Fornitore ${counter}`, leadTimeDays }).returning({ id: suppliers.id });
  return row[0]!.id;
}

const address = { name: "Mario Rossi", line1: "Via Roma 1", postalCode: "20100", city: "Milano", province: "MI", country: "IT" };

async function seedOrder(opts: {
  items: { productId: string; quantity: number }[];
  status?: "pending_payment" | "paid" | "processing" | "shipped" | "delivered" | "cancelled" | "refunded" | "partially_refunded";
  paidAt?: Date | null;
  userId?: string | null;
}): Promise<string> {
  const db = await getDb();
  counter += 1;
  const order = await db
    .insert(orders)
    .values({
      number: `O-TEST-${counter}`,
      email: "kunde@example.com",
      userId: opts.userId ?? null,
      status: opts.status ?? "paid",
      paidAt: opts.paidAt === undefined ? new Date() : opts.paidAt,
      billingAddress: address,
      shippingAddress: address,
      itemsNetCents: 1000,
      totalCents: 1000,
      taxCountry: "IT",
      taxRegime: "forfettario",
      taxTreatment: "forfettario_no_vat",
      accessTokenHash: `hash-${counter}`,
      termsAcceptedAt: new Date(),
    })
    .returning({ id: orders.id });
  const orderId = order[0]!.id;
  await db.insert(orderItems).values(
    opts.items.map((item, position) => ({
      orderId,
      productId: item.productId,
      sku: `SKU-O-${counter}-${position}`,
      name: "Articolo",
      quantity: item.quantity,
      unitNetCents: 1000,
      unitGrossCents: 1000,
      vatRateBp: 0,
      netCents: 1000 * item.quantity,
      vatCents: 0,
      grossCents: 1000 * item.quantity,
      position,
    })),
  );
  return orderId;
}

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

beforeEach(async () => {
  await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

describe("Sichtbarkeit im Shop", () => {
  it("zeigt nur aktive, compliance-gepruefte Produkte ohne offene oder abgelehnte Freigabe", async () => {
    const visible = await seedProduct({ name: "Sichtbar" });
    const approved = await seedProduct({ name: "Freigegeben", approvalState: "approved" });
    const missing = await seedProduct({ name: "Ohne GPSR", complianceStatus: "missing" });
    const blocked = await seedProduct({ name: "Gesperrt", complianceStatus: "blocked" });
    const pending = await seedProduct({ name: "Wartet", approvalState: "pending" });
    const rejected = await seedProduct({ name: "Abgelehnt", approvalState: "rejected" });
    const draft = await seedProduct({ name: "Entwurf", status: "draft" });

    const list = await listProducts({ locale: "it" });
    expect(list.items.map((p) => p.id).sort()).toEqual([visible.id, approved.id].sort());
    for (const hidden of [missing, blocked, pending, rejected, draft]) {
      expect(await getProductBySlug(hidden.slug, "it")).toBeNull();
      expect(await getVariantsByIds(hidden.variantIds, "it")).toEqual([]);
      expect(await getProductShopDetails(hidden.id, "it")).toBeNull();
    }
    expect(await getProductBySlug(visible.slug, "it")).not.toBeNull();
    expect((await getProductSummariesByIds([missing.id, visible.id], "it")).map((p) => p.id)).toEqual([visible.id]);
  });

  it("verweigert die Bestandsreservierung fuer nicht freigegebene Produkte", async () => {
    const pending = await seedProduct({ approvalState: "pending" });
    const missing = await seedProduct({ complianceStatus: "missing" });
    const ok = await seedProduct();
    const db = await getDb();
    await expectDomainError(reserveStock(db, [{ variantId: pending.variantIds[0]!, quantity: 1 }]), "variant_unavailable");
    await expectDomainError(reserveStock(db, [{ variantId: missing.variantIds[0]!, quantity: 1 }]), "variant_unavailable");
    await reserveStock(db, [{ variantId: ok.variantIds[0]!, quantity: 2 }]);
    const stock = (await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, ok.variantIds[0]!)))[0]?.stock;
    expect(stock).toBe(3);
  });

  it("entscheidet im Katalog und in der Kasse gleich", () => {
    for (const status of ["draft", "active", "archived"]) {
      for (const complianceStatus of ["ok", "missing", "blocked"]) {
        for (const approvalState of ["none", "pending", "approved", "rejected"]) {
          const product = { status, complianceStatus, approvalState };
          expect(isPurchasableProduct(product), JSON.stringify(product)).toBe(isShopVisible(product));
        }
      }
    }
  });
});

describe("Filter und Sortierung", () => {
  it("filtert nach Preis, Verfuegbarkeit, Angeboten, Lieferzeit und Variantenmerkmalen", async () => {
    const fast = await seedSupplier(1);
    const slow = await seedSupplier(10);
    const cheapRed = await seedProduct({ name: "Maglia rossa", variants: [{ priceCents: 1500, options: { Colore: "Rosso", Taglia: "M" } }], supplierId: fast });
    const blue = await seedProduct({
      name: "Maglia blu",
      variants: [
        { priceCents: 3000, options: { Colore: "Blu", Taglia: "L" }, compareAtCents: 4000 },
        { priceCents: 3500, options: { Colore: "Blu", Taglia: "XL" } },
      ],
      supplierId: slow,
    });
    const soldOut = await seedProduct({ name: "Maglia esaurita", variants: [{ priceCents: 2000, stock: 0, options: { Colore: "Rosso", Taglia: "L" } }] });

    const byPrice = await listProducts({ locale: "it", minPriceCents: 1600, maxPriceCents: 3000 });
    expect(byPrice.items.map((p) => p.id).sort()).toEqual([blue.id, soldOut.id].sort());

    const inStock = await listProducts({ locale: "it", inStockOnly: true });
    expect(inStock.items.map((p) => p.id)).not.toContain(soldOut.id);
    expect(inStock.total).toBe(2);

    // Omnibus (C22): ohne Preishistorie ist kein Streichpreis belegt -> Angebotsfilter leer, kein Streichpreis.
    const sale = await listProducts({ locale: "it", onSale: true });
    expect(sale.items).toEqual([]);
    expect(sale.total).toBe(0);
    const blueSummary = (await listProducts({ locale: "it" })).items.find((p) => p.id === blue.id);
    expect(blueSummary?.compareAtCents).toBeNull();

    // Ohne Lieferant zaehlt die Bearbeitungszeit 0.
    const quick = await listProducts({ locale: "it", maxLeadTimeDays: 2 });
    expect(quick.items.map((p) => p.id).sort()).toEqual([cheapRed.id, soldOut.id].sort());

    const red = await listProducts({ locale: "it", options: { Colore: ["Rosso"] } });
    expect(red.items.map((p) => p.id).sort()).toEqual([cheapRed.id, soldOut.id].sort());
    const redOrBlueL = await listProducts({ locale: "it", options: { Colore: ["Rosso", "Blu"], Taglia: ["L"] } });
    expect(redOrBlueL.items.map((p) => p.id).sort()).toEqual([blue.id, soldOut.id].sort());

    const asc = await listProducts({ locale: "it", sort: "price_asc" });
    expect(asc.items.map((p) => p.fromPriceCents)).toEqual([1500, 2000, 3000]);
    const desc = await listProducts({ locale: "it", sort: "price_desc" });
    expect(desc.items.map((p) => p.fromPriceCents)).toEqual([3000, 2000, 1500]);
  });

  it("liefert Facetten aus echten Variantendaten des Umfangs", async () => {
    const supplier = await seedSupplier(4);
    const cat = await seedCategory("abbigliamento", "Abbigliamento");
    await seedProduct({ categoryId: cat, variants: [{ priceCents: 1500, options: { Colore: "Rosso" } }], supplierId: supplier });
    await seedProduct({ categoryId: cat, variants: [{ priceCents: 2500, stock: 0, options: { Colore: "Blu", Materiale: "Cotone" } }] });
    await seedProduct({ variants: [{ priceCents: 9900, options: { Colore: "Verde" } }] });

    const facets = await getListingFacets({ locale: "it", categorySlug: "abbigliamento" });
    expect(facets.total).toBe(2);
    expect(facets.priceMinCents).toBe(1500);
    expect(facets.priceMaxCents).toBe(2500);
    expect(facets.inStockCount).toBe(1);
    expect(facets.leadTimes).toEqual([0, 4]);
    // Materiale hat nur einen Wert -> keine Facette.
    expect(facets.options).toEqual([
      {
        name: "Colore",
        values: [
          { value: "Blu", count: 1 },
          { value: "Rosso", count: 1 },
        ],
      },
    ]);
    const unknown = await getListingFacets({ locale: "it", categorySlug: "gibt-es-nicht" });
    expect(unknown).toMatchObject({ total: 0, priceMinCents: null, options: [] });
  });

  it("bildet Facettenwerte numerisch sortiert und je Produkt gezaehlt", () => {
    const facets = optionFacets(
      [
        { productId: "a", options: { Taglia: "10" } },
        { productId: "a", options: { Taglia: "9" } },
        { productId: "b", options: { Taglia: "9", " ": "x" } },
      ],
      "it",
    );
    expect(facets).toEqual([
      {
        name: "Taglia",
        values: [
          { value: "9", count: 2 },
          { value: "10", count: 1 },
        ],
      },
    ]);
  });

  it("weist ungueltige Filterwerte als Eingabefehler ab", async () => {
    await expectDomainError(listProducts({ locale: "it", minPriceCents: -1 }), "invalid_input");
    const tooMany = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, ["v"]]));
    await expectDomainError(listProducts({ locale: "it", options: tooMany }), "invalid_input");
  });
});

describe("Suche", () => {
  it("findet ueber Titel, Beschreibung, Marke und Artikelnummer und mit Wortstamm", async () => {
    const shoes = await seedProduct({ name: "Scarpe da corsa", description: "Leggere e traspiranti" });
    const lamp = await seedProduct({ name: "Lampada", description: "Luce calda per scrivania", brand: "Lumina" });
    const sku = await seedProduct({ name: "Cavo", variants: [{ priceCents: 500, sku: "CAV-USB-C-2M" }] });

    expect((await listProducts({ locale: "it", search: "scarpa" })).items.map((p) => p.id)).toEqual([shoes.id]);
    expect((await listProducts({ locale: "it", search: "scrivania" })).items.map((p) => p.id)).toEqual([lamp.id]);
    expect((await listProducts({ locale: "it", search: "lumina" })).items.map((p) => p.id)).toEqual([lamp.id]);
    expect((await listProducts({ locale: "it", search: "usb-c" })).items.map((p) => p.id)).toEqual([sku.id]);
    expect((await listProducts({ locale: "it", search: "100%_" })).total).toBe(0);
  });

  it("korrigiert Tippfehler ueber den Wortschatz der sichtbaren Produkte", async () => {
    const lamp = await seedProduct({ name: "Lampada da tavolo" });
    await seedProduct({ name: "Lampadina segreta", complianceStatus: "missing" });

    const result = await searchProducts({ locale: "it", search: "lampda" });
    expect(result.correctedFrom).toBe("lampda");
    expect(result.query).toBe("lampada");
    expect(result.items.map((p) => p.id)).toEqual([lamp.id]);

    const nothing = await searchProducts({ locale: "it", search: "xyzzyqq" });
    expect(nothing).toMatchObject({ total: 0, correctedFrom: null, query: "xyzzyqq" });

    const direct = await searchProducts({ locale: "it", search: "tavolo" });
    expect(direct.correctedFrom).toBeNull();
    expect(direct.total).toBe(1);
  });

  it("sortiert nach Relevanz: exakter Titel vor Titelanfang vor Treffer in der Beschreibung", async () => {
    const inDescription = await seedProduct({ name: "Supporto", description: "Ideale per la lampada", createdAt: new Date(Date.UTC(2026, 5, 1)) });
    const prefix = await seedProduct({ name: "Lampada LED", createdAt: new Date(Date.UTC(2026, 1, 1)) });
    const exact = await seedProduct({ name: "Lampada", createdAt: new Date(Date.UTC(2026, 0, 1)) });
    const result = await listProducts({ locale: "it", search: "lampada", sort: "relevance" });
    expect(result.items.map((p) => p.id)).toEqual([exact.id, prefix.id, inDescription.id]);
  });

  it("Fuzzy-Hilfen arbeiten begrenzt und deterministisch", () => {
    expect(boundedLevenshtein("lampda", "lampada", 1)).toBe(1);
    expect(boundedLevenshtein("abc", "xyzabc", 1)).toBe(2);
    expect(tokenize("Scarpe-da corsa, 42!")).toEqual(["scarpe", "corsa"]);
    const vocabulary = buildVocabulary(["Lampada", "Lampade lampade", null]);
    expect(suggestCorrection(["lampadx"], vocabulary)).toEqual(["lampade"]);
    expect(suggestCorrection(["lam"], vocabulary)).toBeNull();
    expect(suggestCorrection(["lampada"], vocabulary)).toBeNull();
  });
});

describe("Bestseller", () => {
  it("zaehlt nur bezahlte Bestellungen der letzten 90 Tage und sortiert nach Stueckzahl", async () => {
    const now = new Date(Date.UTC(2026, 11, 1));
    const a = await seedProduct({ name: "A" });
    const b = await seedProduct({ name: "B" });
    const c = await seedProduct({ name: "C" });
    const hidden = await seedProduct({ name: "Versteckt" });
    const recent = new Date(now.getTime() - 5 * 86_400_000);
    await seedOrder({ items: [{ productId: a.id, quantity: 2 }], paidAt: recent });
    await seedOrder({ items: [{ productId: b.id, quantity: 3 }], paidAt: recent, status: "delivered" });
    await seedOrder({ items: [{ productId: a.id, quantity: 2 }], paidAt: recent, status: "partially_refunded" });
    // Nicht mitgezaehlt: storniert, voll erstattet, unbezahlt, aelter als 90 Tage.
    await seedOrder({ items: [{ productId: c.id, quantity: 50 }], paidAt: recent, status: "cancelled" });
    await seedOrder({ items: [{ productId: c.id, quantity: 50 }], paidAt: recent, status: "refunded" });
    await seedOrder({ items: [{ productId: c.id, quantity: 50 }], paidAt: null, status: "pending_payment" });
    await seedOrder({ items: [{ productId: c.id, quantity: 50 }], paidAt: new Date(now.getTime() - 91 * 86_400_000) });
    await seedOrder({ items: [{ productId: hidden.id, quantity: 99 }], paidAt: recent });
    const db = await getDb();
    await db.update(products).set({ complianceStatus: "blocked" }).where(eq(products.id, hidden.id));

    const list = await listBestsellers({ locale: "it", now });
    expect(list.map((p) => [p.id, p.unitsSold])).toEqual([
      [a.id, 4],
      [b.id, 3],
    ]);
  });

  it("ist ohne Verkaeufe leer", async () => {
    await seedProduct();
    expect(await listBestsellers({ locale: "it" })).toEqual([]);
  });
});

describe("Verwandte Produkte, Vergleich und Produktdetails", () => {
  it("findet verwandte Produkte ueber Kategorie und Marke, ohne das Produkt selbst", async () => {
    const cat = await seedCategory("cucina", "Cucina");
    const base = await seedProduct({ categoryId: cat, brand: "Casa" });
    const both = await seedProduct({ categoryId: cat, brand: " casa " });
    const sameCat = await seedProduct({ categoryId: cat, brand: "Altro" });
    const sameBrand = await seedProduct({ brand: "CASA" });
    await seedProduct({ brand: "Fremd" });
    await seedProduct({ categoryId: cat, complianceStatus: "missing" });

    const related = await listRelatedProducts(base.id, "it", 8);
    expect(related.map((p) => p.id)).toEqual([both.id, sameCat.id, sameBrand.id]);

    const lonely = await seedProduct();
    expect(await listRelatedProducts(lonely.id, "it")).toEqual([]);
    expect(await listRelatedProducts("kein-uuid", "it")).toEqual([]);
  });

  it("liefert Vergleichsdaten mit Merkmalen und Bewertung nur aus veroeffentlichten Bewertungen", async () => {
    const cat = await seedCategory("multimedia", "Multimedia");
    const first = await seedProduct({
      categoryId: cat,
      brand: "Sonic",
      variants: [
        { priceCents: 2000, options: { Colore: "Nero" } },
        { priceCents: 2200, options: { Colore: "Bianco", Potenza: "20 W" } },
      ],
    });
    const second = await seedProduct({ variants: [{ priceCents: 1000 }] });
    const hidden = await seedProduct({ approvalState: "pending" });
    const db = await getDb();
    const user = (await db.insert(users).values({ email: "rev@example.com" }).returning({ id: users.id }))[0]!.id;
    const orderId = await seedOrder({ items: [{ productId: first.id, quantity: 1 }], userId: user });
    const item = (await db.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.orderId, orderId)))[0]!.id;
    await db.insert(productReviews).values({ orderItemId: item, productId: first.id, userId: user, rating: 4, locale: "it", status: "published" });

    const items = await getCompareItems([second.id, first.id, hidden.id, "x"], "it");
    expect(items.map((i) => i.productId)).toEqual([second.id, first.id]);
    expect(items[1]).toMatchObject({
      brand: "Sonic",
      categoryName: "Multimedia",
      fromPriceCents: 2000,
      attributes: { Colore: "Nero, Bianco", Potenza: "20 W" },
      rating: { average: 4, count: 1 },
    });
    expect(items[0]?.rating).toBeNull();
    expect(items[0]?.attributes).toEqual({});
    expect(attributesFromVariants([{ options: { A: " 1 " } }, { options: { A: "1" } }])).toEqual({ A: "1" });
  });

  it("gibt GPSR-Angaben nur mit echten Werten aus und waehlt Warnhinweise mit Sprachrueckfall", async () => {
    const supplier = await seedSupplier(3);
    const full = await seedProduct({
      supplierId: supplier,
      extra: {
        manufacturerName: " Fabbrica SpA ",
        manufacturerAddress: "Via Po 2, Torino",
        manufacturerEmail: "",
        euResponsibleName: null,
        ceMarking: true,
        safetyDocUrl: "http://unsicher.example.com/doc.pdf",
      },
      translationExtra: { safetyWarnings: "Tenere lontano dai bambini", careInstructions: "  " },
    });
    const details = await getProductShopDetails(full.id, "de");
    expect(details).toEqual({
      manufacturer: { name: "Fabbrica SpA", address: "Via Po 2, Torino", email: null },
      euResponsible: null,
      ceMarking: true,
      safetyDocUrl: null,
      safetyWarnings: "Tenere lontano dai bambini",
      careInstructions: null,
      leadTimeDays: 3,
    });
    const bare = await seedProduct({ extra: { ceMarking: false } });
    expect(await getProductShopDetails(bare.id, "it")).toMatchObject({ manufacturer: null, ceMarking: false, leadTimeDays: null, safetyWarnings: null });
  });
});
