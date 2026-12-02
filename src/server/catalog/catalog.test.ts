import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { orderItems, orders, products, suppliers, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { updateSettings } from "@/server/settings";

vi.mock("@/server/tax", () => ({
  getVatRate: vi.fn(async () => 2200),
}));

import {
  addProductImage,
  adjustStock,
  adminGetProduct,
  adminListCategories,
  adminListProducts,
  createCategory,
  createProduct,
  createVariant,
  deleteCategory,
  deleteProduct,
  deleteVariant,
  getCategoryBySlug,
  getLowStockVariants,
  getProductBySlug,
  listCategories,
  listProducts,
  releaseStock,
  removeProductImage,
  reorderProductImages,
  reserveStock,
  setProductStatus,
  setStock,
  slugify,
  updateCategory,
  updateProduct,
  updateVariant,
  upsertCategoryTranslation,
  upsertProductTranslation,
  type CreateProductInput,
} from "./index";
import { nextFreeSlug } from "./slug";

let skuCounter = 0;
const nextSku = () => `SKU-${++skuCounter}`;

/** Legt ein Produkt mit einer Variante an und aktiviert es. */
async function activeProduct(overrides: Partial<CreateProductInput> & { name?: string; priceCents?: number; stock?: number } = {}) {
  const { name = "Lampada da tavolo", priceCents = 2500, stock = 10, ...rest } = overrides;
  const created = await createProduct({
    translations: [{ locale: "it", name, description: "Descrizione" }],
    variants: [{ sku: nextSku(), priceCents, stock }],
    ...rest,
  });
  return setProductStatus(created.id, "active");
}

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe(code);
    return error as DomainError;
  }
  throw new Error(`DomainError("${code}") erwartet, aber kein Fehler geworfen`);
}

async function stockOf(variantId: string): Promise<number> {
  const db = await getDb();
  const rows = await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, variantId));
  return rows[0]?.stock ?? Number.NaN;
}

async function insertOrderFor(productId: string, variantId: string): Promise<void> {
  const db = await getDb();
  const address = { name: "Mario Rossi", line1: "Via Roma 1", postalCode: "20100", city: "Milano", country: "IT" };
  const inserted = await db
    .insert(orders)
    .values({
      number: `O-TEST-${++skuCounter}`,
      email: "kunde@example.com",
      billingAddress: address,
      shippingAddress: address,
      itemsNetCents: 2500,
      totalCents: 2500,
      taxCountry: "IT",
      taxRegime: "forfettario",
      taxTreatment: "forfettario_no_vat",
      accessTokenHash: "hash",
      termsAcceptedAt: new Date(),
    })
    .returning({ id: orders.id });
  const orderId = inserted[0]?.id;
  if (!orderId) throw new Error("Bestellung nicht angelegt");
  await db.insert(orderItems).values({
    orderId,
    productId,
    variantId,
    sku: "X",
    name: "X",
    quantity: 1,
    unitNetCents: 2500,
    unitGrossCents: 2500,
    vatRateBp: 0,
    netCents: 2500,
    vatCents: 0,
    grossCents: 2500,
  });
}

beforeEach(async () => {
  await createTestDb();
  // Diese Tests pruefen Katalog-/Kassenlogik unabhaengig von GPSR: neue Produkte gelten hier als compliance-geprueft.
  // Die Sichtbarkeitsregel (compliance_status/approval_state) selbst testen shop-features.test.ts bzw. shop-rules.test.ts.
  await (await getDb()).execute(sql`alter table products alter column compliance_status set default 'ok'`);
});
afterAll(async () => {
  await closeDb();
});

describe("slugify", () => {
  it("transliteriert Umlaute und Akzente", () => {
    expect(slugify("Größe: Übergroß & Schön")).toBe("groesse-uebergross-and-schoen");
    expect(slugify("Caffè Crème brûlée")).toBe("caffe-creme-brulee");
    expect(slugify("Niño Español ¡Olé!")).toBe("nino-espanol-ole");
    expect(slugify("Cœur de Bœuf – Façade")).toBe("coeur-de-boeuf-facade");
    expect(slugify("Smørrebrød Ærø Łódź")).toBe("smorrebrod-aero-lodz");
    expect(slugify("  --Hello__World!!  ")).toBe("hello-world");
    expect(slugify("L'orologio d’oro")).toBe("lorologio-doro");
  });

  it("behandelt zerlegte Unicode-Schreibweise wie die zusammengesetzte", () => {
    expect(slugify("Mädchen")).toBe("maedchen");
  });

  it("liefert leeren Slug ohne verwertbare Zeichen und kuerzt an Wortgrenzen", () => {
    expect(slugify("!!! ???")).toBe("");
    const long = slugify("wort ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("-")).toBe(false);
    expect(long.endsWith("wort")).toBe(true);
  });

  it("zaehlt belegte Slugs hoch", () => {
    expect(nextFreeSlug("lampe", [])).toBe("lampe");
    expect(nextFreeSlug("lampe", ["lampe", "lampe-2"])).toBe("lampe-3");
  });
});

describe("Slugs in der Datenbank", () => {
  it("vergibt eindeutige Slugs aus dem Namen der Standardsprache", async () => {
    const input: CreateProductInput = {
      translations: [
        { locale: "de", name: "Tischlampe Größe M" },
        { locale: "it", name: "Lampada Città" },
      ],
    };
    const a = await createProduct(input);
    const b = await createProduct(input);
    const c = await createProduct(input);
    expect([a.slug, b.slug, c.slug]).toEqual(["lampada-citta", "lampada-citta-2", "lampada-citta-3"]);
    expect(a.status).toBe("draft");
  });

  it("lehnt einen ausdruecklich angegebenen, belegten Slug ab", async () => {
    await createProduct({ slug: "Mein Slug", translations: [{ locale: "it", name: "A" }] });
    await expectDomainError(createProduct({ slug: "mein-slug", translations: [{ locale: "it", name: "B" }] }), "slug_taken");
    const other = await createProduct({ translations: [{ locale: "it", name: "B" }] });
    await expectDomainError(updateProduct(other.id, { slug: "mein slug" }), "slug_taken");
    const renamed = await updateProduct(other.id, { slug: "Neuer Slug ß" });
    expect(renamed.slug).toBe("neuer-slug-ss");
  });

  it("lehnt doppelte SKUs ab", async () => {
    await createProduct({ translations: [{ locale: "it", name: "A" }], variants: [{ sku: "DUP-1", priceCents: 100 }] });
    await expectDomainError(
      createProduct({ translations: [{ locale: "it", name: "B" }], variants: [{ sku: "DUP-1", priceCents: 100 }] }),
      "sku_taken",
    );
    const p = await createProduct({ translations: [{ locale: "it", name: "C" }] });
    await expectDomainError(createVariant(p.id, { sku: "DUP-1", priceCents: 100 }), "sku_taken");
  });
});

describe("Storefront-Listen", () => {
  it("zeigt nur aktive Produkte mit aktiver Variante", async () => {
    const active = await activeProduct({ name: "Attivo" });
    await createProduct({ translations: [{ locale: "it", name: "Bozza" }], variants: [{ sku: nextSku(), priceCents: 100 }] });
    const archived = await activeProduct({ name: "Archiviato" });
    await setProductStatus(archived.id, "archived");

    const result = await listProducts({ locale: "it" });
    expect(result.total).toBe(1);
    expect(result.items.map((i) => i.id)).toEqual([active.id]);
    expect(await getProductBySlug(archived.slug, "it")).toBeNull();
  });

  it("faellt auf Standardsprache und dann auf die erste vorhandene Uebersetzung zurueck", async () => {
    const p = await activeProduct({ name: "Lampada" });
    await upsertProductTranslation(p.id, { locale: "de", name: "Lampe", description: "Beschreibung" });

    expect((await listProducts({ locale: "de" })).items[0]?.name).toBe("Lampe");
    expect((await listProducts({ locale: "fr" })).items[0]?.name).toBe("Lampada");
    expect((await getProductBySlug(p.slug, "fr"))?.name).toBe("Lampada");
    expect((await getProductBySlug(p.slug, "de"))?.description).toBe("Beschreibung");

    // Standardsprache wechselt auf es (keine Uebersetzung vorhanden): erste vorhandene = "de".
    await updateSettings({ shop: { defaultLocale: "es" } });
    expect((await listProducts({ locale: "fr" })).items[0]?.name).toBe("Lampe");
    expect((await getProductBySlug(p.slug, "en"))?.name).toBe("Lampe");
  });

  it("sucht in Name, Beschreibung, Marke und SKU der angezeigten Sprache", async () => {
    const lamp = await createProduct({
      brand: "Lumina",
      translations: [
        { locale: "it", name: "Lampada da tavolo", description: "Luce calda" },
        { locale: "de", name: "Tischlampe", description: "Warmes Licht" },
      ],
      variants: [{ sku: "LMP-001", priceCents: 4900, stock: 3 }],
    });
    await setProductStatus(lamp.id, "active");
    const chair = await activeProduct({ name: "Sedia 100% legno", brand: "Legno_Vivo" });

    const ids = async (search: string, locale: "it" | "de" = "it") => (await listProducts({ locale, search })).items.map((i) => i.id);
    expect(await ids("LAMPADA")).toEqual([lamp.id]);
    expect(await ids("calda")).toEqual([lamp.id]);
    expect(await ids("lumina")).toEqual([lamp.id]);
    expect(await ids("lmp-001")).toEqual([lamp.id]);
    expect(await ids("tischlampe", "de")).toEqual([lamp.id]);
    // Der deutsche Name wird in der italienischen Ansicht nicht durchsucht.
    expect(await ids("tischlampe", "it")).toEqual([]);
    // Mehrere Begriffe muessen alle treffen.
    expect(await ids("lampada lumina")).toEqual([lamp.id]);
    expect(await ids("lampada legno")).toEqual([]);
    // Platzhalterzeichen werden woertlich gesucht.
    expect(await ids("100%")).toEqual([chair.id]);
    expect(await ids("legno_vivo")).toEqual([chair.id]);
    expect(await ids("%")).toEqual([chair.id]);
    expect(await ids("_")).toEqual([chair.id]);
  });

  it("sortiert, paginiert und begrenzt die Seitengroesse", async () => {
    const cheap = await activeProduct({ name: "Zeta", priceCents: 500 });
    const mid = await activeProduct({ name: "alfa", priceCents: 1500 });
    const expensive = await activeProduct({ name: "Beta", priceCents: 9900 });

    const sorted = async (sort: "price_asc" | "price_desc" | "name") => (await listProducts({ locale: "it", sort })).items.map((i) => i.id);
    expect(await sorted("price_asc")).toEqual([cheap.id, mid.id, expensive.id]);
    expect(await sorted("price_desc")).toEqual([expensive.id, mid.id, cheap.id]);
    expect(await sorted("name")).toEqual([mid.id, expensive.id, cheap.id]);

    const page2 = await listProducts({ locale: "it", sort: "price_asc", page: 2, pageSize: 2 });
    expect(page2).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page2.items.map((i) => i.id)).toEqual([expensive.id]);

    expect((await listProducts({ locale: "it", pageSize: 500 })).pageSize).toBe(60);
    expect((await listProducts({ locale: "it", page: -3, pageSize: 0 })).page).toBe(1);
    await expectDomainError(listProducts({ locale: "xx" as "it" }), "invalid_input");
  });

  it("liefert Ab-Preis, Verfuegbarkeit und erstes Bild; Streichpreis nur mit Omnibus-Beleg (derzeit keiner)", async () => {
    const p = await createProduct({
      translations: [{ locale: "it", name: "Zaino" }],
      variants: [
        { sku: "Z-1", title: "Grande", priceCents: 6000, stock: 0 },
        { sku: "Z-2", title: "Piccolo", priceCents: 4000, compareAtCents: 5500, stock: 0 },
        { sku: "Z-3", title: "Nascosto", priceCents: 100, stock: 99, active: false },
      ],
      images: [{ url: "https://cdn.example.com/a.jpg", alt: "Fronte" }, { url: "https://cdn.example.com/b.jpg" }],
    });
    await setProductStatus(p.id, "active");

    const summary = (await listProducts({ locale: "it" })).items[0];
    expect(summary).toMatchObject({
      fromPriceCents: 4000,
      // C22: frei eingegebener Streichpreis ohne 30-Tage-Tiefstpreis wird nicht gezeigt.
      compareAtCents: null,
      available: false,
      imageUrl: "https://cdn.example.com/a.jpg",
      imageAlt: "Fronte",
      categorySlug: null,
    });

    const detail = await getProductBySlug(p.slug, "it");
    expect(detail?.variants.map((v) => v.sku)).toEqual(["Z-1", "Z-2"]);
    expect(detail?.images).toEqual([
      { url: "https://cdn.example.com/a.jpg", alt: "Fronte" },
      { url: "https://cdn.example.com/b.jpg", alt: "Zaino" },
    ]);
    expect(detail?.available).toBe(false);

    const z1 = detail?.variants[0];
    if (!z1) throw new Error("Variante fehlt");
    await updateVariant(z1.id, { allowBackorder: true });
    expect((await listProducts({ locale: "it" })).items[0]?.available).toBe(true);
    expect((await getProductBySlug(p.slug, "it"))?.variants[0]?.available).toBe(true);
  });

  it("filtert nach featured und Kategorie inklusive Unterkategorien", async () => {
    const parent = await createCategory({ translations: [{ locale: "it", name: "Illuminazione" }] });
    const child = await createCategory({ parentId: parent.id, translations: [{ locale: "it", name: "Lampade da tavolo" }] });
    const other = await createCategory({ translations: [{ locale: "it", name: "Sedie" }] });

    const inParent = await activeProduct({ name: "P1", categoryId: parent.id, featured: true });
    const inChild = await activeProduct({ name: "P2", categoryId: child.id });
    const inOther = await activeProduct({ name: "P3", categoryId: other.id });

    const ids = async (categorySlug: string) => (await listProducts({ locale: "it", categorySlug, sort: "name" })).items.map((i) => i.id);
    expect(await ids("illuminazione")).toEqual([inParent.id, inChild.id]);
    expect(await ids("lampade-da-tavolo")).toEqual([inChild.id]);
    expect(await ids("sedie")).toEqual([inOther.id]);
    expect(await ids("gibt-es-nicht")).toEqual([]);

    const featured = await listProducts({ locale: "it", featured: true });
    expect(featured.items.map((i) => i.id)).toEqual([inParent.id]);
    expect(featured.items[0]?.categorySlug).toBe("illuminazione");

    // Inaktive Oberkategorie blendet den ganzen Teilbaum aus.
    await updateCategory(parent.id, { active: false });
    expect(await ids("illuminazione")).toEqual([]);
    expect(await ids("lampade-da-tavolo")).toEqual([]);
    expect((await listCategories("it")).map((c) => c.slug)).toEqual(["sedie"]);
    expect(await getCategoryBySlug("lampade-da-tavolo", "it")).toBeNull();
    expect((await getProductBySlug(inChild.slug, "it"))?.categorySlug).toBeNull();
  });
});

describe("Kategorien", () => {
  it("uebersetzt mit Fallback und sortiert nach Position", async () => {
    const b = await createCategory({ position: 2, translations: [{ locale: "it", name: "Borse" }] });
    const a = await createCategory({ position: 1, translations: [{ locale: "it", name: "Scarpe", description: "Tutte le scarpe" }] });
    await upsertCategoryTranslation(a.id, { locale: "de", name: "Schuhe" });

    const de = await listCategories("de");
    expect(de.map((c) => c.name)).toEqual(["Schuhe", "Borse"]);
    expect(de[0]?.description).toBeNull();
    expect((await getCategoryBySlug("scarpe", "fr"))?.description).toBe("Tutte le scarpe");
    expect((await adminListCategories()).find((c) => c.id === b.id)?.translations).toEqual([{ locale: "it", name: "Borse", description: null }]);
  });

  it("verhindert Zyklen und das Loeschen von Kategorien mit Unterkategorien", async () => {
    const root = await createCategory({ translations: [{ locale: "it", name: "Radice" }] });
    const mid = await createCategory({ parentId: root.id, translations: [{ locale: "it", name: "Mezzo" }] });
    const leaf = await createCategory({ parentId: mid.id, translations: [{ locale: "it", name: "Foglia" }] });

    await expectDomainError(updateCategory(root.id, { parentId: leaf.id }), "category_cycle");
    await expectDomainError(updateCategory(root.id, { parentId: root.id }), "category_cycle");
    await expectDomainError(deleteCategory(mid.id), "category_has_children");
    await expectDomainError(createCategory({ imageUrl: "http://unsicher.example.com/x.jpg", translations: [{ locale: "it", name: "X" }] }), "invalid_input");

    const p = await activeProduct({ categoryId: leaf.id });
    expect((await adminListCategories()).find((c) => c.id === leaf.id)?.productCount).toBe(1);
    await deleteCategory(leaf.id);
    expect((await adminGetProduct(p.id))?.categoryId).toBeNull();
    expect((await listProducts({ locale: "it" })).total).toBe(1);
  });
});

describe("Bestandsreservierung", () => {
  it("reserviert und gibt wieder frei", async () => {
    const p = await activeProduct({ stock: 5 });
    const variantId = p.variants[0]?.id ?? "";
    const db = await getDb();

    await db.transaction((tx) =>
      reserveStock(tx, [
        { variantId, quantity: 2 },
        { variantId, quantity: 1 },
      ]),
    );
    expect(await stockOf(variantId)).toBe(2);

    await db.transaction((tx) => releaseStock(tx, [{ variantId, quantity: 3 }]));
    expect(await stockOf(variantId)).toBe(5);
  });

  it("wirft out_of_stock mit variantId und hinterlaesst keine Teilreservierung", async () => {
    const a = await activeProduct({ name: "A", stock: 5 });
    const b = await activeProduct({ name: "B", stock: 1 });
    const aId = a.variants[0]?.id ?? "";
    const bId = b.variants[0]?.id ?? "";
    const db = await getDb();
    const items = [
      { variantId: aId, quantity: 2 },
      { variantId: bId, quantity: 2 },
    ];

    const inTx = await expectDomainError(
      db.transaction((tx) => reserveStock(tx, items)),
      "out_of_stock",
    );
    expect(inTx.details).toMatchObject({ variantId: bId, requested: 2, available: 1 });
    expect(await stockOf(aId)).toBe(5);

    // Auch ohne umgebende Transaktion bleibt nichts halb gebucht (Savepoint im Modul).
    await expectDomainError(reserveStock(db, items), "out_of_stock");
    expect(await stockOf(aId)).toBe(5);
    expect(await stockOf(bId)).toBe(1);
  });

  it("laesst bei zwei gleichzeitigen Reservierungen auf den letzten Bestand genau eine zu", async () => {
    const p = await activeProduct({ stock: 1 });
    const variantId = p.variants[0]?.id ?? "";
    const db = await getDb();

    const attempt = () => db.transaction((tx) => reserveStock(tx, [{ variantId, quantity: 1 }]));
    const results = await Promise.allSettled([attempt(), attempt()]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(DomainError);
    expect((rejected[0]?.reason as DomainError).code).toBe("out_of_stock");
    expect((rejected[0]?.reason as DomainError).details).toMatchObject({ variantId });
    expect(await stockOf(variantId)).toBe(0);
  });

  it("verkauft bei vielen parallelen Reservierungen nie mehr als vorhanden", async () => {
    const p = await activeProduct({ stock: 7 });
    const variantId = p.variants[0]?.id ?? "";
    const db = await getDb();
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => db.transaction((tx) => reserveStock(tx, [{ variantId, quantity: 1 }]))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(7);
    expect(await stockOf(variantId)).toBe(0);
  });

  it("erlaubt Backorder und bucht exakt zurueck", async () => {
    const p = await activeProduct({ stock: 1 });
    const variantId = p.variants[0]?.id ?? "";
    await updateVariant(variantId, { allowBackorder: true });
    const db = await getDb();

    await db.transaction((tx) => reserveStock(tx, [{ variantId, quantity: 3 }]));
    expect(await stockOf(variantId)).toBe(-2);
    // Negativer Bestand wird im Shop als 0 gezeigt, bleibt aber bestellbar.
    const shown = (await getProductBySlug(p.slug, "it"))?.variants[0];
    expect(shown).toMatchObject({ stock: 0, available: true });

    await db.transaction((tx) => releaseStock(tx, [{ variantId, quantity: 3 }]));
    expect(await stockOf(variantId)).toBe(1);
  });

  it("wirft variant_unavailable fuer inaktive Varianten, nicht aktive Produkte und unbekannte IDs", async () => {
    const draft = await createProduct({
      translations: [{ locale: "it", name: "Bozza" }],
      variants: [{ sku: nextSku(), priceCents: 100, stock: 5 }],
    });
    const p = await createProduct({
      translations: [{ locale: "it", name: "Due varianti" }],
      variants: [
        { sku: nextSku(), priceCents: 100, stock: 5 },
        { sku: nextSku(), priceCents: 100, stock: 5, active: false },
      ],
    });
    await setProductStatus(p.id, "active");
    const db = await getDb();

    const reserve = (variantId: string) => db.transaction((tx) => reserveStock(tx, [{ variantId, quantity: 1 }]));
    const err = await expectDomainError(reserve(draft.variants[0]?.id ?? ""), "variant_unavailable");
    expect(err.details).toMatchObject({ variantId: draft.variants[0]?.id });
    await expectDomainError(reserve(p.variants[1]?.id ?? ""), "variant_unavailable");
    await expectDomainError(reserve("7b0c0f6e-3f0a-4c58-9d55-0d3f4f1f2a10"), "variant_unavailable");
    await expectDomainError(reserveStock(db, [{ variantId: "keine-uuid", quantity: 1 }]), "invalid_input");
    await expectDomainError(reserveStock(db, [{ variantId: p.variants[0]?.id ?? "", quantity: 0 }]), "invalid_input");

    // Freigabe fuer inzwischen geloeschte Varianten scheitert nicht.
    await releaseStock(db, [{ variantId: "7b0c0f6e-3f0a-4c58-9d55-0d3f4f1f2a10", quantity: 1 }]);
  });
});

describe("Aktivierungsregeln", () => {
  it("verlangt eine aktive Variante mit Preis > 0", async () => {
    const p = await createProduct({ translations: [{ locale: "it", name: "Senza varianti" }] });
    const noVariant = await expectDomainError(setProductStatus(p.id, "active"), "product_not_activatable");
    expect(noVariant.details?.problems).toEqual(["no_active_variant_with_price"]);

    const free = await createVariant(p.id, { sku: nextSku(), priceCents: 0 });
    await expectDomainError(setProductStatus(p.id, "active"), "product_not_activatable");

    await updateVariant(free.id, { priceCents: 1990, active: false });
    await expectDomainError(setProductStatus(p.id, "active"), "product_not_activatable");

    await updateVariant(free.id, { active: true });
    expect((await setProductStatus(p.id, "active")).status).toBe("active");
  });

  it("verlangt einen Namen in der Standardsprache", async () => {
    const p = await createProduct({
      translations: [{ locale: "de", name: "Nur deutsch" }],
      variants: [{ sku: nextSku(), priceCents: 1000 }],
    });
    const err = await expectDomainError(setProductStatus(p.id, "active"), "product_not_activatable");
    expect(err.details?.problems).toEqual(["missing_default_locale_name"]);

    await upsertProductTranslation(p.id, { locale: "it", name: "Ora anche italiano" });
    expect((await setProductStatus(p.id, "active")).status).toBe("active");
  });

  it("haelt aktive Produkte verkaeuflich", async () => {
    const p = await activeProduct();
    const variantId = p.variants[0]?.id ?? "";
    await expectDomainError(updateVariant(variantId, { active: false }), "product_requires_sellable_variant");
    await expectDomainError(updateVariant(variantId, { priceCents: 0 }), "product_requires_sellable_variant");
    await expectDomainError(deleteVariant(variantId), "product_requires_sellable_variant");
    expect((await adminGetProduct(p.id))?.variants[0]).toMatchObject({ active: true, priceCents: 2500 });

    await setProductStatus(p.id, "draft");
    expect(await deleteVariant(variantId)).toEqual({ outcome: "deleted" });
  });
});

describe("Verwaltung", () => {
  it("loescht nie bestellte Produkte und archiviert bestellte", async () => {
    const fresh = await activeProduct({ name: "Nuovo" });
    expect(await deleteProduct(fresh.id)).toEqual({ outcome: "deleted" });
    expect(await adminGetProduct(fresh.id)).toBeNull();

    const sold = await activeProduct({ name: "Venduto" });
    const second = await createVariant(sold.id, { sku: nextSku(), priceCents: 3000 });
    await insertOrderFor(sold.id, sold.variants[0]?.id ?? "");
    expect((await adminGetProduct(sold.id))?.hasOrders).toBe(true);

    // Bestellte Variante wird nur deaktiviert, die andere haelt das Produkt verkaeuflich.
    expect(await deleteVariant(sold.variants[0]?.id ?? "")).toEqual({ outcome: "deactivated" });
    expect(await deleteVariant(second.id).catch((e: DomainError) => e.code)).toBe("product_requires_sellable_variant");

    expect(await deleteProduct(sold.id)).toEqual({ outcome: "archived" });
    expect((await adminGetProduct(sold.id))?.status).toBe("archived");
    expect((await listProducts({ locale: "it" })).total).toBe(0);
    await expectDomainError(deleteProduct("7b0c0f6e-3f0a-4c58-9d55-0d3f4f1f2a10"), "product_not_found");
  });

  it("validiert Bild-URLs und ordnet Bilder neu", async () => {
    const p = await createProduct({ translations: [{ locale: "it", name: "Con immagini" }] });
    for (const url of ["http://cdn.example.com/a.jpg", "ftp://cdn.example.com/a.jpg", "javascript:alert(1)", "https://user:pw@cdn.example.com/a.jpg", "kein url"]) {
      await expectDomainError(addProductImage(p.id, { url }), "invalid_input");
    }
    const a = await addProductImage(p.id, { url: "https://cdn.example.com/a.jpg", alt: "A" });
    const b = await addProductImage(p.id, { url: "https://cdn.example.com/b.jpg" });
    const c = await addProductImage(p.id, { url: "https://cdn.example.com/c.jpg", alt: "  " });
    expect([a.position, b.position, c.position]).toEqual([0, 1, 2]);
    expect(c.alt).toBeNull();

    await reorderProductImages(p.id, [c.id, a.id, b.id]);
    expect((await adminGetProduct(p.id))?.images.map((i) => i.id)).toEqual([c.id, a.id, b.id]);
    await expectDomainError(reorderProductImages(p.id, [c.id, a.id]), "invalid_image_order");
    await expectDomainError(reorderProductImages(p.id, [c.id, a.id, a.id]), "invalid_image_order");

    await removeProductImage(a.id);
    expect((await adminGetProduct(p.id))?.images.map((i) => i.id)).toEqual([c.id, b.id]);
    await expectDomainError(removeProductImage(a.id), "image_not_found");
  });

  it("korrigiert Bestand atomar und meldet niedrige Bestaende", async () => {
    const p = await activeProduct({ name: "Scorta", stock: 4 });
    const variantId = p.variants[0]?.id ?? "";
    expect(await adjustStock(variantId, -3)).toEqual({ stock: 1 });
    await expectDomainError(adjustStock(variantId, -2), "stock_out_of_range");
    expect(await stockOf(variantId)).toBe(1);
    await expectDomainError(adjustStock(variantId, 0), "invalid_input");
    await expectDomainError(adjustStock("7b0c0f6e-3f0a-4c58-9d55-0d3f4f1f2a10", 1), "variant_not_found");

    const full = await activeProduct({ name: "Pieno", stock: 50 });
    const archived = await activeProduct({ name: "Vecchio", stock: 0 });
    await setProductStatus(archived.id, "archived");

    const low = await getLowStockVariants(3);
    expect(low.map((l) => l.variantId)).toEqual([variantId]);
    expect(low[0]).toMatchObject({ productName: "Scorta", stock: 1, productStatus: "active" });

    expect(await setStock(full.variants[0]?.id ?? "", 2)).toEqual({ stock: 2 });
    expect((await getLowStockVariants(3)).map((l) => l.stock)).toEqual([1, 2]);
  });

  it("berechnet die Marge je Steuerregime", async () => {
    const p = await createProduct({
      translations: [{ locale: "it", name: "Margine" }],
      variants: [{ sku: nextSku(), priceCents: 12200, costCents: 6000 }],
    });
    // Forfettario: kein IVA-Ausweis, Preis = Erloes.
    expect((await adminGetProduct(p.id))?.variants[0]).toMatchObject({ netPriceCents: 12200, marginCents: 6200, marginBp: 5082 });

    // Ordinario mit Bruttopreisen: 22 % IVA herausrechnen (Steuersatz kommt vom gemockten Steuermodul).
    await updateSettings({ tax: { regime: "ordinario" } });
    expect((await adminGetProduct(p.id))?.variants[0]).toMatchObject({ netPriceCents: 10000, marginCents: 4000, marginBp: 4000 });

    await updateSettings({ tax: { pricesIncludeVat: false } });
    expect((await adminGetProduct(p.id))?.variants[0]).toMatchObject({ netPriceCents: 12200, marginCents: 6200 });
  });

  it("listet Produkte fuer die Verwaltung mit Filtern", async () => {
    const db = await getDb();
    const supplier = await db.insert(suppliers).values({ code: "ACME", name: "Acme Srl" }).returning({ id: suppliers.id });
    const supplierId = supplier[0]?.id ?? "";

    const draft = await createProduct({
      supplierId,
      brand: "Lumina",
      translations: [{ locale: "de", name: "Nur Deutsch" }],
      variants: [{ sku: "ADM-1", priceCents: 1000, stock: 3, supplierSku: "SUP-77", ean: "4006381333931" }],
      images: [{ url: "https://cdn.example.com/x.jpg" }],
    });
    const active = await activeProduct({ name: "Attivo" });

    const all = await adminListProducts();
    expect(all.total).toBe(2);
    expect((await adminListProducts({ status: "active" })).items.map((i) => i.id)).toEqual([active.id]);

    const bySupplier = await adminListProducts({ supplierId });
    expect(bySupplier.items).toHaveLength(1);
    expect(bySupplier.items[0]).toMatchObject({
      id: draft.id,
      name: "Nur Deutsch",
      supplierName: "Acme Srl",
      status: "draft",
      variantCount: 1,
      activeVariantCount: 1,
      totalStock: 3,
      minPriceCents: 1000,
      imageUrl: "https://cdn.example.com/x.jpg",
    });
    for (const search of ["sup-77", "4006381333931", "adm-1", "lumina", "deutsch", "nur-deutsch"]) {
      expect((await adminListProducts({ search })).items.map((i) => i.id)).toEqual([draft.id]);
    }
    expect((await adminListProducts({ search: "gibt es nicht" })).total).toBe(0);
    expect((await adminListProducts({ pageSize: 1, page: 2 })).items).toHaveLength(1);
    await expectDomainError(adminListProducts({ pageSize: 1000 }), "invalid_input");
    await expectDomainError(createProduct({ supplierId: "7b0c0f6e-3f0a-4c58-9d55-0d3f4f1f2a10", translations: [{ locale: "it", name: "X" }] }), "supplier_not_found");
  });

  it("validiert Produkt- und Varianteneingaben", async () => {
    await expectDomainError(createProduct({ translations: [] }), "invalid_input");
    await expectDomainError(
      createProduct({
        translations: [
          { locale: "it", name: "A" },
          { locale: "it", name: "B" },
        ],
      }),
      "invalid_input",
    );
    const p = await createProduct({ translations: [{ locale: "it", name: "Valido" }], originCountry: "it", hsCode: "9405.11" });
    expect(p).toMatchObject({ originCountry: "IT", hsCode: "9405.11", vatClass: "standard" });
    await expectDomainError(createVariant(p.id, { sku: nextSku(), priceCents: 10.5 }), "invalid_input");
    await expectDomainError(createVariant(p.id, { sku: nextSku(), priceCents: -1 }), "invalid_input");
    await expectDomainError(createVariant(p.id, { sku: nextSku(), priceCents: 1000, compareAtCents: 900 }), "invalid_input");
    await expectDomainError(updateProduct(p.id, { originCountry: "ITA" }), "invalid_input");

    const updated = await updateProduct(p.id, { brand: "  ", featured: true, vatClass: "reduced" });
    expect(updated).toMatchObject({ brand: null, featured: true, vatClass: "reduced", originCountry: "IT" });
    const rows = await (await getDb()).select().from(products).where(eq(products.id, p.id));
    expect(rows[0]?.slug).toBe("valido");
  });
});
