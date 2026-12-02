import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { productImages, products, productTranslations, settings as settingsTable, shippingRates, variants } from "@/db/schema";
import { updateSettings } from "@/server/settings";
import { absoluteImageUrl, buildMerchantFeed, cheapestShipping, feedPrice, isValidGtin, merchantFeed, plainText, xmlEscape } from "./feed";
import { seedCategory, seedProduct, seedShippingRate } from "./test-helpers";

let db: Db;

beforeAll(async () => {
  process.env.APP_URL = "https://shop.example";
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  await db.delete(productImages);
  await db.delete(variants);
  await db.delete(productTranslations);
  await db.delete(products);
  await db.delete(shippingRates);
  await db.delete(settingsTable);
});

describe("Hilfsfunktionen", () => {
  it("prueft GTIN-Pruefziffern", () => {
    expect(isValidGtin("4006381333931")).toBe(true);
    expect(isValidGtin("4006381333932")).toBe(false);
    expect(isValidGtin("96385074")).toBe(true);
    expect(isValidGtin("12345")).toBe(false);
    expect(isValidGtin("0000000000000")).toBe(false);
  });

  it("formatiert Preise, entschaerft XML und bereinigt HTML", () => {
    expect(feedPrice(2990)).toBe("29.90 EUR");
    expect(feedPrice(5)).toBe("0.05 EUR");
    expect(xmlEscape(`a & <b> "c" 'd'\u0001`)).toBe("a &amp; &lt;b&gt; &quot;c&quot; &apos;d&apos;");
    expect(plainText("<p>Erste&nbsp;Zeile</p><script>alert(1)</script><ul><li>Punkt</li></ul>")).toBe("Erste Zeile\nPunkt");
    expect(absoluteImageUrl("/uploads/a.jpg")).toBe("https://shop.example/uploads/a.jpg");
    expect(absoluteImageUrl("javascript:alert(1)")).toBeNull();
  });

  it("waehlt den guenstigsten passenden Versandtarif und beachtet Gratisgrenze und Gewicht", () => {
    const base = { id: "x", active: true, createdAt: new Date(), deliveryDaysMin: 2, deliveryDaysMax: 5, minWeightGrams: 0, maxWeightGrams: null, freeAboveCents: null };
    const rates = [
      { ...base, name: "Standard", countries: ["IT"], priceCents: 490 },
      { ...base, name: "Leicht", countries: ["IT"], priceCents: 290, maxWeightGrams: 300 },
      { ...base, name: "Gratis ab 50", countries: ["IT"], priceCents: 990, freeAboveCents: 5000 },
      { ...base, name: "DE", countries: ["DE"], priceCents: 100 },
    ];
    expect(cheapestShipping(rates, "IT", 500, 2000)).toEqual({ name: "Standard", priceCents: 490 });
    expect(cheapestShipping(rates, "IT", 200, 2000)).toEqual({ name: "Leicht", priceCents: 290 });
    expect(cheapestShipping(rates, "IT", 500, 6000)).toEqual({ name: "Gratis ab 50", priceCents: 0 });
    expect(cheapestShipping(rates, "FR", 500, 2000)).toBeNull();
  });
});

describe("merchantFeed", () => {
  it("nimmt nur veroeffentlichte, compliance-gepruefte, kaufbare Produkte auf und begruendet jeden Ausschluss", async () => {
    const categoryId = await seedCategory(db, "Cucina & Casa");
    await seedShippingRate(db, { freeAboveCents: 5000 });
    const ok = await seedProduct(db, {
      categoryId,
      variants: [
        { sku: "LAMP-W", title: "Bianco", priceCents: 2990, compareAtCents: 3990 },
        { sku: "LAMP-B", title: "Nero", priceCents: 5990, ean: null },
        { sku: "LAMP-X", title: "Rosso", stock: 0, allowBackorder: true },
      ],
    });
    const draft = await seedProduct(db, { status: "draft" });
    const noCompliance = await seedProduct(db, { compliance: "missing" });
    const noImage = await seedProduct(db, { image: null });
    const noTranslation = await seedProduct(db, { name: null });
    const soldOut = await seedProduct(db, { variants: [{ stock: 0 }] });
    const noDescription = await seedProduct(db, { description: "<p> </p>" });

    const result = await buildMerchantFeed("it");
    expect(result.itemCount).toBe(2);
    expect(result.priceCountry).toBe("IT");
    const reasonsOf = (id: string) => result.checks.find((c) => c.productId === id)?.reasons;
    expect(result.checks.find((c) => c.productId === ok.productId)).toMatchObject({ included: true, itemCount: 2 });
    expect(reasonsOf(draft.productId)).toEqual(["not_published"]);
    expect(reasonsOf(noCompliance.productId)).toEqual(["compliance_not_ok"]);
    expect(reasonsOf(noImage.productId)).toEqual(["missing_image"]);
    expect(reasonsOf(noTranslation.productId)).toEqual(["missing_translation"]);
    expect(reasonsOf(soldOut.productId)).toEqual(["out_of_stock"]);
    expect(reasonsOf(noDescription.productId)).toEqual(["missing_description"]);

    const xml = result.body;
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">')).toBe(true);
    // Variante mit Streichpreis: nur der aktuelle Preis (Omnibus: kein belegter 30-Tage-Tiefstpreis); GTIN vorhanden.
    expect(xml).toContain(
      "<item><g:id>LAMP-W</g:id><g:item_group_id>" +
        ok.productId +
        "</g:item_group_id><title>Lampada da tavolo – Bianco</title><description>Lampada LED dimmerabile con braccio regolabile. Luce calda.</description>" +
        `<link>https://shop.example/it/product/${ok.slug}</link><g:image_link>https://cdn.example.com/lampada.jpg</g:image_link>` +
        "<g:availability>in_stock</g:availability><g:price>29.90 EUR</g:price><g:brand>Acme</g:brand>" +
        "<g:gtin>4006381333931</g:gtin><g:product_type>Cucina &amp; Casa</g:product_type>" +
        "<g:shipping><g:country>IT</g:country><g:service>Standard</g:service><g:price>4.90 EUR</g:price></g:shipping><g:shipping_weight>500 g</g:shipping_weight></item>",
    );
    // Ohne GTIN: identifier_exists=no; ab 50 EUR versandkostenfrei.
    expect(xml).toMatch(/<g:id>LAMP-B<\/g:id>.*<g:identifier_exists>no<\/g:identifier_exists>.*<g:price>0\.00 EUR<\/g:price><\/g:shipping>/);
    expect(xml).not.toContain("LAMP-X");
    expect(result.checks.find((c) => c.productId === ok.productId)?.warnings).toContain("no_gtin");

    const contract = await merchantFeed("it");
    expect(contract.contentType).toBe("application/xml; charset=utf-8");
    expect(contract.itemCount).toBe(2);
    expect(contract.skipped).toHaveLength(6);
  });

  it("C3: nimmt nicht freigegebene oder abgelehnte Produkte nicht auf (wie isShopVisible)", async () => {
    const pending = await seedProduct(db, { variants: [{ sku: "APPR-PENDING" }] });
    const rejected = await seedProduct(db, { variants: [{ sku: "APPR-REJECTED" }] });
    const approved = await seedProduct(db, { variants: [{ sku: "APPR-OK" }] });
    await db.update(products).set({ approvalState: "pending" }).where(eq(products.id, pending.productId));
    await db.update(products).set({ approvalState: "rejected" }).where(eq(products.id, rejected.productId));
    await db.update(products).set({ approvalState: "approved" }).where(eq(products.id, approved.productId));
    const result = await buildMerchantFeed("it");
    expect(result.body).not.toContain("APPR-PENDING");
    expect(result.body).not.toContain("APPR-REJECTED");
    expect(result.body).toContain("APPR-OK");
    expect(result.itemCount).toBe(1);
    expect(result.checks.find((c) => c.productId === pending.productId)).toMatchObject({ included: false, reasons: ["not_approved"] });
    expect(result.checks.find((c) => c.productId === rejected.productId)).toMatchObject({ included: false, reasons: ["not_approved"] });
  });

  it("C22: uebertraegt keinen Streichpreis (g:sale_price), solange kein 30-Tage-Tiefstpreis belegt ist", async () => {
    await seedProduct(db, { variants: [{ sku: "OMNI-1", priceCents: 1990, compareAtCents: 4990 }] });
    const xml = (await buildMerchantFeed("it")).body;
    expect(xml).toContain("<g:id>OMNI-1</g:id>");
    expect(xml).toContain("<g:price>19.90 EUR</g:price>");
    expect(xml).not.toContain("g:sale_price");
    expect(xml).not.toContain("49.90 EUR");
  });

  it("liefert bei Verkaufsstopp einen leeren Feed", async () => {
    await seedProduct(db);
    await updateSettings({ control: { killSwitches: { sales: true } } });
    const result = await buildMerchantFeed("it");
    expect(result.itemCount).toBe(0);
    expect(result.checks[0]?.reasons).toEqual(["sales_paused"]);
  });

  it("schlaegt bei Nettopreisen (ordinario) die USt des Ziellandes auf", async () => {
    await updateSettings({ tax: { regime: "ordinario", pricesIncludeVat: false } });
    const { seedVatRates } = await import("@/server/tax");
    await seedVatRates();
    await seedShippingRate(db);
    await seedProduct(db, { variants: [{ sku: "NET-1", priceCents: 1000 }] });
    const xml = (await buildMerchantFeed("it")).body;
    expect(xml).toContain("<g:price>12.20 EUR</g:price>");
    expect(xml).toContain("<g:shipping><g:country>IT</g:country><g:service>Standard</g:service><g:price>5.98 EUR</g:price></g:shipping>");
  });

  it("meldet fehlende Versandtarife und Ziellaender als Hinweis", async () => {
    await updateSettings({ shop: { shipToCountries: ["IT"] } });
    const p = await seedProduct(db);
    const it = await buildMerchantFeed("it");
    expect(it.checks.find((c) => c.productId === p.productId)?.warnings).toContain("no_shipping_rate");
    const de = await buildMerchantFeed("de");
    expect(de.priceCountry).toBeNull();
    expect(de.checks[0]?.reasons).toEqual(["missing_translation"]);
    expect(de.checks[0]?.warnings).toContain("no_target_country");
  });
});
