import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import {
  jobs,
  ledgerEntries,
  orderItems,
  orders,
  productImages,
  productTranslations,
  products,
  purchaseOrderItems,
  purchaseOrders,
  shipments,
  supplierSyncRuns,
  suppliers,
  variants,
  type AddressSnapshot,
  type FeedMapping,
} from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  onShipmentRecorded: vi.fn(async (_orderId: string, _shipmentId: string) => undefined),
  reevaluateShipmentState: vi.fn(async (_orderId: string) => undefined),
}));

vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup, default: { lookup: mocks.lookup } }));

vi.mock("@/server/orders", async () => {
  const { orderCounters } = await import("@/db/schema");
  const { sql } = await import("drizzle-orm");
  return {
    onShipmentRecorded: mocks.onShipmentRecorded,
    reevaluateShipmentState: mocks.reevaluateShipmentState,
    // Fortlaufende Nummer wie im Bestellmodul: Zaehler in order_counters innerhalb der Transaktion.
    nextNumber: async (tx: DbOrTx, kind: "order" | "purchase_order") => {
      const year = new Date().getFullYear();
      const [row] = await tx
        .insert(orderCounters)
        .values({ kind, year, lastNumber: 1 })
        .onConflictDoUpdate({ target: [orderCounters.kind, orderCounters.year], set: { lastNumber: sql`${orderCounters.lastNumber} + 1` } })
        .returning({ n: orderCounters.lastNumber });
      return `${kind === "order" ? "O" : "PO"}-${year}-${String(row?.n ?? 0).padStart(6, "0")}`;
    },
  };
});

vi.mock("@/server/jobs", async () => {
  const { jobs: jobsTable } = await import("@/db/schema");
  const { getDb } = await import("@/db");
  return {
    enqueueJob: async (type: string, payload: unknown, opts?: { dedupeKey?: string; tx?: DbOrTx }) => {
      const db = opts?.tx ?? (await getDb());
      await db
        .insert(jobsTable)
        .values({ type, payload, dedupeKey: opts?.dedupeKey ?? null })
        .onConflictDoNothing({ target: jobsTable.dedupeKey });
    },
  };
});

vi.mock("@/server/accounting", async () => {
  const { ledgerEntries: ledger } = await import("@/db/schema");
  const { getDb } = await import("@/db");
  return {
    recordLedgerEntry: async (
      entry: {
        date: Date;
        type: "supplier_cost";
        description: string;
        amountCents: number;
        country?: string | null;
        orderId?: string | null;
        purchaseOrderId?: string | null;
        dedupeKey: string;
      },
      tx?: DbOrTx,
    ) => {
      const db = tx ?? (await getDb());
      await db
        .insert(ledger)
        .values({
          date: entry.date.toISOString().slice(0, 10),
          type: entry.type,
          description: entry.description,
          amountCents: entry.amountCents,
          country: entry.country ?? null,
          orderId: entry.orderId ?? null,
          purchaseOrderId: entry.purchaseOrderId ?? null,
          dedupeKey: entry.dedupeKey,
        })
        .onConflictDoNothing({ target: ledger.dedupeKey });
    },
  };
});

vi.mock("@/server/auth", () => ({
  encryptSecret: (plain: string) => `enc:${Buffer.from(plain, "utf8").toString("base64")}`,
  decryptSecret: (encrypted: string) => Buffer.from(encrypted.replace(/^enc:/, ""), "base64").toString("utf8"),
}));

vi.mock("@/server/tax", () => ({ getVatRate: vi.fn(async () => 2200) }));

import {
  buildPurchaseOrderCsv,
  cancelPurchaseOrder,
  createPurchaseOrdersForOrder,
  createSupplier,
  enqueueDueFeedSyncs,
  getPurchaseOrder,
  getSupplier,
  getSupplierStats,
  importFeedFromText,
  importTrackingCsv,
  listPurchaseOrders,
  listSuppliers,
  listSyncRuns,
  markPurchaseOrderSentManually,
  recordShipment,
  registerAdapter,
  sendPurchaseOrder,
  syncSupplierFeed,
  testFeed,
  updateSupplier,
  type SupplierAdapter,
} from "./index";
import { feedTransport, fetchFeedText } from "./net/safe-fetch";

let db: Db;
const fetchMock = vi.fn<(input: URL | string, init?: RequestInit) => Promise<Response>>();

const ADDRESS: AddressSnapshot = {
  name: "Maria Rossi",
  company: null,
  line1: "Via Roma 12",
  line2: "Scala B",
  postalCode: "20121",
  city: "Milano",
  province: "MI",
  country: "IT",
  phone: "+39 333 1234567",
};

let seq = 0;
const next = () => String(++seq).padStart(4, "0");

async function addVariant(supplierId: string | null, supplierSku: string | null, v: { stock?: number; costCents?: number; priceCents?: number } = {}) {
  const n = next();
  const [product] = await db.insert(products).values({ slug: `p-${n}`, status: "active", supplierId }).returning();
  if (!product) throw new Error("Produkt nicht angelegt");
  const [variant] = await db
    .insert(variants)
    .values({ productId: product.id, sku: `SKU-${n}`, supplierSku, stock: v.stock ?? 0, costCents: v.costCents ?? 0, priceCents: v.priceCents ?? 1000 })
    .returning();
  if (!variant) throw new Error("Variante nicht angelegt");
  return variant;
}

async function variantById(id: string) {
  const [row] = await db.select().from(variants).where(eq(variants.id, id));
  if (!row) throw new Error("Variante fehlt");
  return row;
}

type ItemSeed = { supplierId: string | null; supplierSku: string | null; quantity: number; unitCostCents: number; name?: string; variantId?: string | null };

async function addOrder(items: ItemSeed[], status: "paid" | "pending_payment" = "paid", address: AddressSnapshot = ADDRESS) {
  const n = next();
  const [order] = await db
    .insert(orders)
    .values({
      number: `O-TEST-${n}`,
      email: "kunde@example.com",
      status,
      billingAddress: address,
      shippingAddress: address,
      itemsNetCents: 10000,
      totalCents: 12200,
      taxCountry: "IT",
      taxRegime: "ordinario",
      taxTreatment: "domestic",
      accessTokenHash: `hash-${n}`,
      termsAcceptedAt: new Date(),
      paidAt: status === "paid" ? new Date() : null,
    })
    .returning();
  if (!order) throw new Error("Bestellung nicht angelegt");
  let i = 0;
  for (const item of items) {
    i++;
    await db.insert(orderItems).values({
      orderId: order.id,
      supplierId: item.supplierId,
      variantId: item.variantId ?? null,
      sku: `SHOP-${n}-${i}`,
      supplierSku: item.supplierSku,
      name: item.name ?? `Artikel ${i}`,
      quantity: item.quantity,
      unitNetCents: 1000,
      unitGrossCents: 1220,
      vatRateBp: 2200,
      netCents: 1000 * item.quantity,
      vatCents: 220 * item.quantity,
      grossCents: 1220 * item.quantity,
      unitCostCents: item.unitCostCents,
    });
  }
  return order;
}

async function poById(id: string) {
  const [row] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!row) throw new Error("PO fehlt");
  return row;
}

async function jobsOfType(type: string) {
  return db.select().from(jobs).where(eq(jobs.type, type));
}

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe(code);
    return e as DomainError;
  }
  throw new Error(`DomainError(${code}) erwartet, aber kein Fehler geworfen`);
}

beforeAll(async () => {
  db = await createTestDb();
  vi.spyOn(feedTransport, "request").mockImplementation(fetchMock);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeDb();
});

beforeEach(() => {
  fetchMock.mockReset();
  mocks.lookup.mockReset();
  mocks.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  mocks.onShipmentRecorded.mockClear();
  mocks.reevaluateShipmentState.mockClear();
});

/* ------------------------------------------------------------------ */

describe("Lieferantenverwaltung", () => {
  it("speichert Zugangsdaten nur verschluesselt und gibt sie nie zurueck", async () => {
    const created = await createSupplier({
      code: "cred-1",
      name: "Geheim GmbH",
      type: "csv_feed",
      feedUrl: "https://feeds.example.com/a.csv",
      credentials: { username: "shop", password: "s3cret-pass" },
    });
    expect(created.code).toBe("CRED-1");
    expect(created.hasCredentials).toBe(true);
    expect(JSON.stringify(created)).not.toContain("s3cret-pass");
    expect(created).not.toHaveProperty("credentialsEncrypted");
    expect(created).not.toHaveProperty("credentials");

    const [row] = await db.select().from(suppliers).where(eq(suppliers.id, created.id));
    expect(row?.credentialsEncrypted).toMatch(/^enc:/);
    expect(row?.credentialsEncrypted).not.toContain("s3cret-pass");

    const listed = await listSuppliers();
    expect(JSON.stringify(listed)).not.toContain("enc:");
    const loaded = await getSupplier(created.id);
    expect(loaded?.hasCredentials).toBe(true);

    // Aenderung ohne credentials laesst sie unveraendert, null loescht sie.
    const renamed = await updateSupplier(created.id, { name: "Geheim AG" });
    expect(renamed.name).toBe("Geheim AG");
    expect(renamed.hasCredentials).toBe(true);
    const cleared = await updateSupplier(created.id, { credentials: null });
    expect(cleared.hasCredentials).toBe(false);
  });

  it("lehnt doppelte Codes, ungueltige Eingaben und unbekannte Adapter ab", async () => {
    await createSupplier({ code: "DUP", name: "Erster" });
    await expectDomainError(createSupplier({ code: "dup", name: "Zweiter" }), "supplier_code_taken");
    await expectDomainError(createSupplier({ code: "mit leerzeichen", name: "X" }), "validation_error");
    await expectDomainError(createSupplier({ code: "URLCRED", name: "X", feedUrl: "https://user:pw@example.com/f.csv" }), "validation_error");
    await expectDomainError(createSupplier({ code: "API-NONE", name: "X", type: "api" }), "adapter_not_configured");
    await expectDomainError(createSupplier({ code: "API-UNK", name: "X", type: "api", adapter: "gibt_es_nicht" }), "adapter_not_found");
    await expectDomainError(updateSupplier("00000000-0000-4000-8000-000000000000", { name: "X" }), "supplier_not_found");
  });

  it("reiht faellige Feed-Abgleiche genau einmal ein", async () => {
    const due = await createSupplier({ code: "DUE-1", name: "Faellig", type: "csv_feed", feedUrl: "https://feeds.example.com/due.csv", syncIntervalMinutes: 60 });
    const recent = await createSupplier({ code: "DUE-2", name: "Gerade gelaufen", type: "csv_feed", feedUrl: "https://feeds.example.com/r.csv", syncIntervalMinutes: 60 });
    await db.update(suppliers).set({ lastSyncAt: new Date(Date.now() - 5 * 60_000) }).where(eq(suppliers.id, recent.id));
    await createSupplier({ code: "DUE-3", name: "Aus", type: "csv_feed", feedUrl: "https://feeds.example.com/o.csv", syncIntervalMinutes: 0 });
    await createSupplier({ code: "DUE-4", name: "Inaktiv", type: "csv_feed", feedUrl: "https://feeds.example.com/i.csv", syncIntervalMinutes: 60, active: false });
    await createSupplier({ code: "DUE-5", name: "Ohne URL", type: "xml_feed", syncIntervalMinutes: 60 });

    expect(await enqueueDueFeedSyncs()).toBe(1);
    await enqueueDueFeedSyncs();
    const queued = await jobsOfType("supplier.sync_feed");
    expect(queued).toHaveLength(1);
    expect(queued[0]?.payload).toEqual({ supplierId: due.id });
  });
});

/* ------------------------------------------------------------------ */

describe("Feed-Import", () => {
  const csvMapping: FeedMapping = {
    fields: { supplierSku: "sku", name: "titolo", costDecimal: "prezzo", stock: "qty", imageUrl: "img", brand: "marca" },
    markupBp: 5000,
    createMissing: true,
  };
  const CSV =
    "﻿sku;titolo;prezzo;qty;img;marca\r\n" +
    "A-1;Articolo A;6,00;12;https://img.example.com/a.jpg;Acme\r\n" +
    "NEW-1;Lampada Nuova;10,00;5;https://img.example.com/n.jpg;Acme\r\n" +
    "B-1;Articolo B;7,00;abc;;Acme\r\n" +
    "BROKEN;nur-zwei\r\n" +
    "A-1;Doppelt;6,00;1;;Acme\r\n";

  it("CSV: aktualisiert Bestand, Einkaufs- und Verkaufspreis, legt fehlende Artikel als Entwurf an, setzt fehlende auf 0", async () => {
    const supplier = await createSupplier({ code: "CSV1", name: "CSV Lieferant", type: "csv_feed", feedUrl: "https://feeds.example.com/catalog.csv", feedMapping: csvMapping });
    const a = await addVariant(supplier.id, "A-1", { stock: 1, costCents: 500, priceCents: 999 });
    const b = await addVariant(supplier.id, "B-1", { stock: 4, costCents: 700, priceCents: 1499 });
    const c = await addVariant(supplier.id, "C-1", { stock: 7, costCents: 300, priceCents: 799 });
    const foreign = await addVariant(null, "A-1", { stock: 9, costCents: 111, priceCents: 222 });
    fetchMock.mockResolvedValueOnce(new Response(CSV, { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } }));

    const { runId } = await syncSupplierFeed(supplier.id);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.redirect).toBe("manual");
    expect(mocks.lookup).toHaveBeenCalledWith("feeds.example.com", expect.objectContaining({ all: true }));

    // 6,00 + 50 % = 9,00 netto, + 22 % IVA = 10,98 -> 10,99
    expect(await variantById(a.id)).toMatchObject({ stock: 12, costCents: 600, priceCents: 1099 });
    // fehlerhafte Zeile: Artikel bleibt unveraendert und wird nicht auf 0 gesetzt
    expect(await variantById(b.id)).toMatchObject({ stock: 4, costCents: 700, priceCents: 1499 });
    // fehlt im Feed: Bestand 0, Variante bleibt bestehen
    expect(await variantById(c.id)).toMatchObject({ stock: 0, costCents: 300, priceCents: 799, active: true });
    // gleiche Lieferanten-SKU bei fremdem Produkt bleibt unberuehrt
    expect(await variantById(foreign.id)).toMatchObject({ stock: 9, costCents: 111, priceCents: 222 });

    const [created] = await db.select().from(variants).where(eq(variants.sku, "CSV1-NEW-1"));
    // 10,00 + 50 % = 15,00, + 22 % = 18,30 -> 17,99
    expect(created).toMatchObject({ supplierSku: "NEW-1", costCents: 1000, priceCents: 1799, stock: 5 });
    const [product] = await db.select().from(products).where(eq(products.id, created?.productId ?? ""));
    expect(product).toMatchObject({ status: "draft", supplierId: supplier.id, brand: "Acme" });
    expect(product?.slug).toBe("lampada-nuova-new-1");
    const [translation] = await db.select().from(productTranslations).where(eq(productTranslations.productId, product?.id ?? ""));
    expect(translation).toMatchObject({ locale: "it", name: "Lampada Nuova" });
    const [image] = await db.select().from(productImages).where(eq(productImages.productId, product?.id ?? ""));
    expect(image?.url).toBe("https://img.example.com/n.jpg");

    const [run] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, runId));
    expect(run?.status).toBe("succeeded");
    expect(run?.finishedAt).toBeInstanceOf(Date);
    expect(run?.stats).toMatchObject({ read: 5, updated: 1, created: 1, skipped: 0, deactivated: 1 });
    expect(run?.stats?.errors).toHaveLength(3);
    expect(run?.stats?.errors.join("\n")).toMatch(/Zeile 4: Bestand ungueltig/);
    expect(run?.stats?.errors.join("\n")).toMatch(/Zeile 5: Spaltenanzahl/);
    expect(run?.stats?.errors.join("\n")).toMatch(/Zeile 6: .*mehrfach/);
    expect((await getSupplier(supplier.id))?.lastSyncAt).toBeInstanceOf(Date);

    // Zweiter Lauf mit demselben Feed aendert nichts mehr und legt nichts doppelt an.
    fetchMock.mockResolvedValueOnce(new Response(CSV, { status: 200 }));
    const second = await syncSupplierFeed(supplier.id);
    const [run2] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, second.runId));
    expect(run2?.stats).toMatchObject({ read: 5, updated: 0, created: 0, skipped: 2, deactivated: 0 });
    expect(await db.select().from(variants).where(eq(variants.supplierSku, "NEW-1"))).toHaveLength(1);

    const runs = await listSyncRuns(supplier.id);
    expect(runs).toHaveLength(2);
    const stats = await getSupplierStats(supplier.id);
    expect(stats).toMatchObject({ productCount: 4, activeProductCount: 3, variantCount: 4, variantsInStock: 3 });
    expect(stats.lastSync?.status).toBe("succeeded");
  });

  it("XML: liest itemPath und Attribute; ohne Aufschlag bleibt der Verkaufspreis, unbekannte Artikel werden uebersprungen", async () => {
    const supplier = await createSupplier({
      code: "XML1",
      name: "XML Lieferant",
      type: "xml_feed",
      feedUrl: "https://feeds.example.com/catalog.xml",
      feedMapping: { itemPath: "catalog.products.product", fields: { supplierSku: "@id", name: "name", costCents: "price", stock: "availability.qty" } },
    });
    const x1 = await addVariant(supplier.id, "X-1", { stock: 0, costCents: 1000, priceCents: 2999 });
    const gone = await addVariant(supplier.id, "X-9", { stock: 2 });
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <catalog><products>
        <product id="X-1"><name>Sedia</name><price currency="EUR">1250</price><availability><qty>3</qty></availability></product>
        <product id="X-2"><name>Tavolo</name><price currency="EUR">9900</price><availability><qty>0</qty></availability></product>
        <product><name>Senza codice</name><price>100</price></product>
      </products></catalog>`;
    fetchMock.mockResolvedValueOnce(new Response(xml, { status: 200, headers: { "content-type": "application/xml" } }));

    const { runId } = await syncSupplierFeed(supplier.id);

    expect(await variantById(x1.id)).toMatchObject({ stock: 3, costCents: 1250, priceCents: 2999 });
    expect(await variantById(gone.id)).toMatchObject({ stock: 0 });
    expect(await db.select().from(variants).where(eq(variants.supplierSku, "X-2"))).toHaveLength(0);
    const [run] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, runId));
    expect(run?.status).toBe("succeeded");
    expect(run?.stats).toMatchObject({ read: 3, updated: 1, created: 0, skipped: 1, deactivated: 1 });
    expect(run?.stats?.errors).toEqual([expect.stringMatching(/Zeile 3: Lieferanten-SKU fehlt/)]);
  });

  it("ein Feed ohne gueltige Artikel schlaegt fehl und setzt keinen Bestand auf 0", async () => {
    const supplier = await createSupplier({
      code: "EMPTY1",
      name: "Leer",
      type: "csv_feed",
      feedUrl: "https://feeds.example.com/empty.csv",
      feedMapping: { fields: { supplierSku: "sku", stock: "qty" } },
    });
    const v = await addVariant(supplier.id, "E-1", { stock: 5 });
    fetchMock.mockResolvedValueOnce(new Response("artikel;menge\nE-1;3\n", { status: 200 }));

    const err = await expectDomainError(syncSupplierFeed(supplier.id), "feed_sync_failed");
    expect(err.details?.cause).toBe("feed_empty");
    expect(await variantById(v.id)).toMatchObject({ stock: 5 });
    const [run] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, String(err.details?.runId)));
    expect(run?.status).toBe("failed");
    expect(run?.error).toMatch(/keine gueltigen Artikel/);
    expect((await getSupplier(supplier.id))?.lastSyncAt).toBeInstanceOf(Date);
  });

  it("HTTP-Fehler werden als fehlgeschlagener Lauf protokolliert", async () => {
    const supplier = await createSupplier({
      code: "HTTP500",
      name: "Kaputt",
      type: "csv_feed",
      feedUrl: "https://feeds.example.com/500.csv",
      feedMapping: { fields: { supplierSku: "sku" } },
    });
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    const err = await expectDomainError(syncSupplierFeed(supplier.id), "feed_sync_failed");
    expect(err.details?.cause).toBe("feed_http_error");
  });

  it("beschraenkt die protokollierten Fehler auf 50 Eintraege", async () => {
    const supplier = await createSupplier({
      code: "MANYERR",
      name: "Viele Fehler",
      type: "manual",
      feedMapping: { fields: { supplierSku: "sku", stock: "qty" } },
    });
    await addVariant(supplier.id, "OK-1", { stock: 1 });
    const lines = ["sku;qty", "OK-1;2"];
    for (let i = 0; i < 80; i++) lines.push(`BAD-${i};x`);
    const { runId } = await importFeedFromText(supplier.id, lines.join("\n"), "csv");
    const [run] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, runId));
    expect(run?.stats).toMatchObject({ read: 81, updated: 1 });
    expect(run?.stats?.errors).toHaveLength(50);
    expect(run?.stats?.errors[49]).toBe("... und 31 weitere Fehler");
  });

  it("importFeedFromText gleicht eine hochgeladene Datei ohne Netzwerkzugriff ab", async () => {
    const supplier = await createSupplier({
      code: "UPLOAD1",
      name: "Upload",
      type: "manual",
      feedMapping: { fields: { supplierSku: "Art.Nr.", costDecimal: "EK", stock: "Lager" } },
    });
    const v = await addVariant(supplier.id, "U-1", { stock: 0, costCents: 100, priceCents: 500 });
    const { runId } = await importFeedFromText(supplier.id, "Art.Nr.,EK,Lager\nU-1,2.35,40\n", "csv");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await variantById(v.id)).toMatchObject({ stock: 40, costCents: 235, priceCents: 500 });
    const [run] = await db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.id, runId));
    expect(run?.stats).toMatchObject({ read: 1, updated: 1 });
  });

  it("ueberschreibt reservierten Bestand nicht: offene Reservierungen bleiben vom Feed-Wert abgezogen", async () => {
    const supplier = await createSupplier({
      code: "RESERVE1",
      name: "Reserviert",
      type: "manual",
      feedMapping: { fields: { supplierSku: "sku", stock: "qty" } },
    });
    // Variante mit Lieferantenbestand 10; der Kunde bestellt 1 Stueck (reserveStock: 10 -> 9), Zahlung steht aus.
    const pending = await addVariant(supplier.id, "R-1", { stock: 9 });
    const pendingOrder = await addOrder([{ supplierId: supplier.id, supplierSku: "R-1", quantity: 1, unitCostCents: 100, variantId: pending.id }], "pending_payment");
    // Bezahlt, PO noch nicht uebermittelt (pending): der Lieferant kennt die Menge noch nicht.
    const unsent = await addVariant(supplier.id, "R-2", { stock: 3 });
    const unsentOrder = await addOrder([{ supplierId: supplier.id, supplierSku: "R-2", quantity: 2, unitCostCents: 100, variantId: unsent.id }]);
    await createPurchaseOrdersForOrder(unsentOrder.id);
    // Bezahlt und PO bereits uebermittelt: der Lieferant hat die Menge abgezogen, der Feed-Wert gilt unveraendert.
    const sent = await addVariant(supplier.id, "R-3", { stock: 3 });
    const sentOrder = await addOrder([{ supplierId: supplier.id, supplierSku: "R-3", quantity: 2, unitCostCents: 100, variantId: sent.id }]);
    await markPurchaseOrderSentManually((await createPurchaseOrdersForOrder(sentOrder.id)).purchaseOrderIds[0] ?? "");
    // Fehlt im Feed, aber unbezahlt reserviert: 0 abzueglich Reservierung.
    const missing = await addVariant(supplier.id, "R-4", { stock: 4 });
    await addOrder([{ supplierId: supplier.id, supplierSku: "R-4", quantity: 1, unitCostCents: 100, variantId: missing.id }], "pending_payment");

    await importFeedFromText(supplier.id, "sku;qty\nR-1;10\nR-2;5\nR-3;3\n", "csv");
    expect((await variantById(pending.id)).stock).toBe(9);
    expect((await variantById(unsent.id)).stock).toBe(3);
    expect((await variantById(sent.id)).stock).toBe(3);
    expect((await variantById(missing.id)).stock).toBe(-1);

    // Der Lieferant meldet weniger als reserviert: der Bestand wird negativ, damit die Freigabe exakt zurueckbucht.
    await importFeedFromText(supplier.id, "sku;qty\nR-1;0\nR-2;5\nR-3;3\n", "csv");
    expect((await variantById(pending.id)).stock).toBe(-1);

    // Bestellung laeuft ab: releaseStock (Bestellmodul) bucht +1 -> exakt der Lieferantenbestand, kein Phantombestand.
    await db.update(orders).set({ status: "cancelled", cancelledAt: new Date() }).where(eq(orders.id, pendingOrder.id));
    await db.update(variants).set({ stock: -1 + 1 }).where(eq(variants.id, pending.id));
    await importFeedFromText(supplier.id, "sku;qty\nR-1;10\nR-2;5\nR-3;3\n", "csv");
    expect((await variantById(pending.id)).stock).toBe(10);
  });

  it("testFeed zeigt Spalten und die ersten 5 gemappten Zeilen, ohne zu schreiben", async () => {
    const rows = ["sku,name,price,stock"];
    for (let i = 1; i <= 8; i++) rows.push(`T-${i},Artikel ${i},${i}.50,${i}`);
    rows[3] = "T-3,Artikel 3,kaputt,3";
    fetchMock.mockResolvedValue(new Response(rows.join("\n"), { status: 200 }));
    const variantsBefore = (await db.select({ id: variants.id }).from(variants)).length;
    const runsBefore = (await db.select({ id: supplierSyncRuns.id }).from(supplierSyncRuns)).length;

    const result = await testFeed({
      url: "https://feeds.example.com/test.csv",
      type: "csv_feed",
      mapping: { fields: { supplierSku: "sku", name: "name", costDecimal: "price", stock: "stock" }, createMissing: true },
    });
    expect(result.columns).toEqual(["sku", "name", "price", "stock"]);
    expect(result.totalRows).toBe(8);
    expect(result.rows).toHaveLength(5);
    expect(result.rows[0]).toMatchObject({ line: 2, item: { supplierSku: "T-1", name: "Artikel 1", costCents: 150, stock: 1 }, error: null });
    expect(result.rows[2]?.item).toBeNull();
    expect(result.rows[2]?.error).toMatch(/Einkaufspreis/);

    // Ohne Feldzuordnung: nur Spalten und Rohwerte (fuer die Mapping-Maske).
    fetchMock.mockResolvedValue(new Response(rows.join("\n"), { status: 200 }));
    const raw = await testFeed({ url: "https://feeds.example.com/test.csv", type: "csv_feed" });
    expect(raw.rows[0]).toMatchObject({ raw: { sku: "T-1", name: "Artikel 1" }, item: null, error: null });

    expect((await db.select({ id: variants.id }).from(variants)).length).toBe(variantsBefore);
    expect((await db.select({ id: supplierSyncRuns.id }).from(supplierSyncRuns)).length).toBe(runsBefore);
  });
});

/* ------------------------------------------------------------------ */

describe("SSRF-Schutz beim Feed-Abruf", () => {
  it("lehnt private IP-Adressen und andere Protokolle ab, ohne eine Verbindung zu oeffnen", async () => {
    for (const url of [
      "http://127.0.0.1/feed.csv",
      "http://10.0.0.5:8080/feed.csv",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/feed.csv",
      "http://[::ffff:192.168.1.10]/feed.csv",
      "ftp://feeds.example.com/feed.csv",
      "file:///etc/passwd",
      "https://user:pass@feeds.example.com/feed.csv",
    ]) {
      await expectDomainError(fetchFeedText(url), "feed_url_forbidden");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lehnt Hostnamen ab, die auf interne Adressen aufloesen (auch wenn nur eine von mehreren intern ist)", async () => {
    mocks.lookup.mockResolvedValueOnce([{ address: "192.168.1.20", family: 4 }]);
    await expectDomainError(fetchFeedText("https://intern.example.com/feed.csv"), "feed_url_forbidden");
    mocks.lookup.mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
      { address: "fd00:ec2::254", family: 6 },
    ]);
    await expectDomainError(fetchFeedText("https://gemischt.example.com/feed.csv"), "feed_url_forbidden");
    mocks.lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    await expectDomainError(fetchFeedText("https://gibtsnicht.example.com/feed.csv"), "feed_host_unresolved");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prueft jedes Weiterleitungsziel erneut", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } }));
    await expectDomainError(fetchFeedText("https://feeds.example.com/redirect.csv"), "feed_url_forbidden");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    mocks.lookup.mockReset();
    mocks.lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]).mockResolvedValueOnce([{ address: "10.0.0.8", family: 4 }]);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://rebind.example.net/feed.csv" } }));
    await expectDomainError(fetchFeedText("https://feeds.example.com/redirect.csv"), "feed_url_forbidden");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.lookup).toHaveBeenLastCalledWith("rebind.example.net", expect.anything());
  });

  it("folgt hoechstens 3 Weiterleitungen und sendet Zugangsdaten nicht an fremde Hosts", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/schritt-2.csv" } }))
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "https://cdn.example.org/feed.csv" } }))
      .mockResolvedValueOnce(new Response("sku\nA\n", { status: 200 }));
    const ok = await fetchFeedText("https://feeds.example.com/start.csv", { headers: { authorization: "Basic abc" } });
    expect(ok.text).toBe("sku\nA\n");
    expect(ok.finalUrl).toBe("https://cdn.example.org/feed.csv");
    const headersOf = (i: number) => fetchMock.mock.calls[i]?.[1]?.headers as Record<string, string>;
    expect(headersOf(0).authorization).toBe("Basic abc");
    expect(headersOf(1).authorization).toBe("Basic abc");
    expect(headersOf(2).authorization).toBeUndefined();

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(null, { status: 302, headers: { location: "https://feeds.example.com/loop.csv" } }));
    await expectDomainError(fetchFeedText("https://feeds.example.com/loop.csv"), "feed_too_many_redirects");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("bricht bei Ueberschreitung des Groessenlimits und bei Zeitueberschreitung ab", async () => {
    fetchMock.mockResolvedValueOnce(new Response("x".repeat(2000), { status: 200 }));
    await expectDomainError(fetchFeedText("https://feeds.example.com/gross.csv", { maxBytes: 1000 }), "feed_too_large");
    fetchMock.mockResolvedValueOnce(new Response("klein", { status: 200, headers: { "content-length": "999999999" } }));
    await expectDomainError(fetchFeedText("https://feeds.example.com/gross.csv", { maxBytes: 1000 }), "feed_too_large");

    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    await expectDomainError(fetchFeedText("https://feeds.example.com/langsam.csv", { timeoutMs: 20 }), "feed_timeout");
  });

  it("ein Lieferant mit interner Feed-URL erzeugt einen fehlgeschlagenen Lauf", async () => {
    const supplier = await createSupplier({ code: "SSRF1", name: "Intern", type: "csv_feed", feedUrl: "http://192.168.0.10/feed.csv", feedMapping: { fields: { supplierSku: "sku" } } });
    const err = await expectDomainError(syncSupplierFeed(supplier.id), "feed_sync_failed");
    expect(err.details?.cause).toBe("feed_url_forbidden");
    expect(fetchMock).not.toHaveBeenCalled();
    await expectDomainError(testFeed(supplier.id), "feed_url_forbidden");
  });
});

/* ------------------------------------------------------------------ */

describe("Lieferantenbestellungen", () => {
  it("teilt die Bestellung je Lieferant auf, ist idempotent und meldet Positionen ohne Lieferant", async () => {
    const { updateSettings } = await import("@/server/settings");
    await updateSettings({ shop: { supportEmail: "verwaltung@example.com" } });
    const s1 = await createSupplier({ code: "SPLIT-A", name: "Lieferant A", orderEmail: "ordini@a.example.com", autoForward: true });
    const s2 = await createSupplier({ code: "SPLIT-B", name: "Lieferant B" });
    const order = await addOrder([
      { supplierId: s1.id, supplierSku: "A-100", quantity: 2, unitCostCents: 500, name: "Lampe" },
      { supplierId: s2.id, supplierSku: "B-200", quantity: 1, unitCostCents: 1250, name: "Tisch" },
      { supplierId: s1.id, supplierSku: null, quantity: 3, unitCostCents: 100, name: "Kabel" },
      { supplierId: null, supplierSku: null, quantity: 1, unitCostCents: 0, name: "Eigenartikel" },
    ]);

    const first = await createPurchaseOrdersForOrder(order.id);
    expect(first.purchaseOrderIds).toHaveLength(2);
    const pos = await db.select().from(purchaseOrders).where(eq(purchaseOrders.orderId, order.id));
    const poA = pos.find((p) => p.supplierId === s1.id);
    const poB = pos.find((p) => p.supplierId === s2.id);
    expect(poA).toMatchObject({ status: "pending", costCents: 2 * 500 + 3 * 100 });
    expect(poB).toMatchObject({ status: "pending", costCents: 1250 });
    expect(poA?.number).toMatch(/^PO-\d{4}-\d{6}$/);
    expect(poA?.number).not.toBe(poB?.number);

    const itemsA = await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, poA?.id ?? ""));
    expect(itemsA.map((i) => [i.supplierSku, i.quantity, i.unitCostCents]).sort()).toEqual(
      [
        ["A-100", 2, 500],
        [expect.stringMatching(/^SHOP-/), 3, 100],
      ].sort(),
    );

    // autoForward nur fuer Lieferant A
    const sendJobs = (await jobsOfType("supplier.send_purchase_order")).filter((j) => pos.some((p) => (j.payload as { purchaseOrderId: string }).purchaseOrderId === p.id));
    expect(sendJobs.map((j) => j.payload)).toEqual([{ purchaseOrderId: poA?.id }]);

    // Hinweis an die Verwaltung fuer die Position ohne Lieferant
    const alerts = (await jobsOfType("email.send")).filter((j) => (j.payload as { entityId?: string }).entityId === order.id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.payload).toMatchObject({
      to: "verwaltung@example.com",
      template: "admin_alert",
      data: { orderNumber: order.number, items: [{ name: "Eigenartikel", quantity: 1 }] },
    });

    // Der Status der Kundenbestellung wird nicht veraendert.
    const [after] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(after?.status).toBe("paid");

    // Wiederholung: gleiche POs, keine neuen Jobs, keine neuen Positionen.
    const second = await createPurchaseOrdersForOrder(order.id);
    expect([...second.purchaseOrderIds].sort()).toEqual([...first.purchaseOrderIds].sort());
    expect(await db.select().from(purchaseOrders).where(eq(purchaseOrders.orderId, order.id))).toHaveLength(2);
    expect(await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, poA?.id ?? ""))).toHaveLength(2);
    expect((await jobsOfType("email.send")).filter((j) => (j.payload as { entityId?: string }).entityId === order.id)).toHaveLength(1);
    expect((await jobsOfType("supplier.send_purchase_order")).filter((j) => (j.payload as { purchaseOrderId: string }).purchaseOrderId === poA?.id)).toHaveLength(1);

    const listed = await listPurchaseOrders({ orderId: order.id });
    expect(listed.total).toBe(2);
    expect(listed.items.map((p) => p.supplierCode).sort()).toEqual(["SPLIT-A", "SPLIT-B"]);
    expect((await listPurchaseOrders({ search: order.number, status: ["pending"] })).total).toBe(2);
  });

  it("legt fuer unbezahlte oder unbekannte Bestellungen nichts an", async () => {
    const s = await createSupplier({ code: "UNPAID", name: "X" });
    const order = await addOrder([{ supplierId: s.id, supplierSku: "U-1", quantity: 1, unitCostCents: 100 }], "pending_payment");
    await expectDomainError(createPurchaseOrdersForOrder(order.id), "order_not_paid");
    await expectDomainError(createPurchaseOrdersForOrder("00000000-0000-4000-8000-000000000000"), "order_not_found");
    await expectDomainError(createPurchaseOrdersForOrder("keine-uuid"), "validation_error");
    expect(await db.select().from(purchaseOrders).where(eq(purchaseOrders.orderId, order.id))).toHaveLength(0);
  });

  it("E-Mail-Lieferant: reiht die Bestell-Mail ein, setzt sent und verbucht die Kosten genau einmal", async () => {
    const s = await createSupplier({ code: "MAIL1", name: "Mail Lieferant", orderEmail: "ordini@mail.example.com", country: "de" });
    const order = await addOrder([{ supplierId: s.id, supplierSku: "M-1", quantity: 4, unitCostCents: 250 }]);
    const { purchaseOrderIds } = await createPurchaseOrdersForOrder(order.id);
    const poId = purchaseOrderIds[0] ?? "";

    await sendPurchaseOrder(poId, { automatic: false });
    await sendPurchaseOrder(poId, { automatic: false });

    const po = await poById(poId);
    expect(po).toMatchObject({ status: "sent", sentVia: "email", lastError: null });
    expect(po.sentAt).toBeInstanceOf(Date);
    const mails = (await jobsOfType("email.send")).filter((j) => (j.payload as { entityId?: string }).entityId === poId);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.payload).toMatchObject({ to: "ordini@mail.example.com", template: "supplier_purchase_order", data: { purchaseOrderId: poId } });
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, poId));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ type: "supplier_cost", amountCents: -1000, dedupeKey: `supplier_cost:${poId}`, country: "DE", orderId: order.id });
  });

  it("manueller Lieferant: sendPurchaseOrder laesst die PO offen; die Verwaltung markiert sie als gesendet", async () => {
    const s = await createSupplier({ code: "MAN1", name: "Manuell" });
    const order = await addOrder([{ supplierId: s.id, supplierSku: "H-1", quantity: 1, unitCostCents: 900 }]);
    const { purchaseOrderIds } = await createPurchaseOrdersForOrder(order.id);
    const poId = purchaseOrderIds[0] ?? "";

    await expect(sendPurchaseOrder(poId, { automatic: false })).resolves.toBeUndefined();
    expect(await poById(poId)).toMatchObject({ status: "pending", sentAt: null, sentVia: null });
    expect(await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, poId))).toHaveLength(0);
    expect((await getPurchaseOrder(poId))?.channel).toBe("manual");

    await markPurchaseOrderSentManually(poId, " AB-4711 ");
    expect(await poById(poId)).toMatchObject({ status: "sent", sentVia: "manual", supplierReference: "AB-4711" });
    await markPurchaseOrderSentManually(poId, "AB-4712");
    expect(await poById(poId)).toMatchObject({ status: "sent", supplierReference: "AB-4712" });
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, poId));
    expect(ledger.map((l) => l.amountCents)).toEqual([-900]);
  });

  it("API-Adapter: Fehler werden gespeichert und weitergereicht, die Wiederholung gelingt", async () => {
    const submit = vi.fn<SupplierAdapter["submitOrder"]>();
    registerAdapter({
      key: "test_api",
      capabilities: { catalog: false, orders: true, tracking: false },
      fetchCatalog: async () => ({ columns: [], rows: [] }),
      submitOrder: submit,
      fetchTracking: async () => [],
    });
    const s = await createSupplier({ code: "API1", name: "API Lieferant", type: "api", adapter: "test_api", credentials: { apiKey: "k-123" } });
    const order = await addOrder([{ supplierId: s.id, supplierSku: "P-1", quantity: 2, unitCostCents: 300 }]);
    const { purchaseOrderIds } = await createPurchaseOrdersForOrder(order.id);
    const poId = purchaseOrderIds[0] ?? "";

    submit.mockRejectedValueOnce(new Error("503 Service Unavailable"));
    await expect(sendPurchaseOrder(poId, { automatic: false })).rejects.toThrow("503 Service Unavailable");
    expect(await poById(poId)).toMatchObject({ status: "failed", lastError: "503 Service Unavailable", sentAt: null });
    expect(await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, poId))).toHaveLength(0);

    submit.mockResolvedValueOnce({ status: "sent", supplierReference: "EXT-99", shippingCostCents: 450 });
    await sendPurchaseOrder(poId, { automatic: false });
    expect(submit).toHaveBeenCalledTimes(2);
    const [ctx, payload] = submit.mock.calls[1] ?? [];
    expect(ctx?.credentials).toEqual({ apiKey: "k-123" });
    expect(payload).toMatchObject({ number: (await poById(poId)).number, shippingAddress: { city: "Milano" }, items: [{ supplierSku: "P-1", quantity: 2, unitCostCents: 300 }] });
    expect(await poById(poId)).toMatchObject({ status: "sent", sentVia: "api", supplierReference: "EXT-99", shippingCostCents: 450, lastError: null });
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, poId));
    expect(ledger.map((l) => l.amountCents)).toEqual([-(600 + 450)]);

    await sendPurchaseOrder(poId, { automatic: false });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("Stornierung: offene PO ohne Buchung, gesendete PO mit Ausgleichsbuchung, versendete PO gar nicht", async () => {
    const s = await createSupplier({ code: "CANCEL1", name: "Storno" });
    const o1 = await addOrder([{ supplierId: s.id, supplierSku: "S-1", quantity: 1, unitCostCents: 700 }]);
    const o2 = await addOrder([{ supplierId: s.id, supplierSku: "S-1", quantity: 1, unitCostCents: 700 }]);
    const o3 = await addOrder([{ supplierId: s.id, supplierSku: "S-1", quantity: 1, unitCostCents: 700 }]);
    const p1 = (await createPurchaseOrdersForOrder(o1.id)).purchaseOrderIds[0] ?? "";
    const p2 = (await createPurchaseOrdersForOrder(o2.id)).purchaseOrderIds[0] ?? "";
    const p3 = (await createPurchaseOrdersForOrder(o3.id)).purchaseOrderIds[0] ?? "";

    await cancelPurchaseOrder(p1, "Kunde hat storniert");
    expect(await poById(p1)).toMatchObject({ status: "cancelled", cancelReason: "Kunde hat storniert", lastError: null });
    expect(await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, p1))).toHaveLength(0);
    await sendPurchaseOrder(p1, { automatic: false });
    expect((await poById(p1)).status).toBe("cancelled");
    await expectDomainError(markPurchaseOrderSentManually(p1), "purchase_order_cancelled");

    await markPurchaseOrderSentManually(p2);
    await cancelPurchaseOrder(p2);
    await cancelPurchaseOrder(p2);
    const ledger2 = await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, p2));
    expect(ledger2.map((l) => l.amountCents).sort((a, b) => a - b)).toEqual([-700, 700]);

    await recordShipment({ purchaseOrderId: p3, carrier: "GLS", trackingNumber: "G1" });
    await expectDomainError(cancelPurchaseOrder(p3), "purchase_order_not_cancellable");
    await expectDomainError(recordShipment({ purchaseOrderId: p1, trackingNumber: "X" }), "purchase_order_cancelled");
  });

  it("laesst das Bestellmodul nach jeder Stornierung den Versandstand neu bewerten (auch bei Wiederholung)", async () => {
    const s = await createSupplier({ code: "CANCEL2", name: "Storno Neubewertung" });
    const order = await addOrder([{ supplierId: s.id, supplierSku: "S-2", quantity: 1, unitCostCents: 700 }]);
    const poId = (await createPurchaseOrdersForOrder(order.id)).purchaseOrderIds[0] ?? "";

    await cancelPurchaseOrder(poId, "Lieferant kann nicht liefern");
    expect(mocks.reevaluateShipmentState).toHaveBeenCalledExactlyOnceWith(order.id);
    expect((await poById(poId)).status).toBe("cancelled");

    // Schlaegt die Neubewertung fehl, bleibt die Stornierung gespeichert; die Wiederholung holt sie nach.
    const other = await addOrder([{ supplierId: s.id, supplierSku: "S-3", quantity: 1, unitCostCents: 700 }]);
    const otherPo = (await createPurchaseOrdersForOrder(other.id)).purchaseOrderIds[0] ?? "";
    mocks.reevaluateShipmentState.mockRejectedValueOnce(new Error("Datenbank nicht erreichbar"));
    await expect(cancelPurchaseOrder(otherPo)).rejects.toThrow("Datenbank nicht erreichbar");
    expect((await poById(otherPo)).status).toBe("cancelled");
    await cancelPurchaseOrder(otherPo);
    expect(mocks.reevaluateShipmentState).toHaveBeenCalledTimes(3);
    expect(mocks.reevaluateShipmentState).toHaveBeenLastCalledWith(other.id);
  });
});

/* ------------------------------------------------------------------ */

describe("Bestell-CSV", () => {
  it("enthaelt Kopf, Lieferadresse und Positionen - Semikolon-getrennt mit UTF-8-BOM", async () => {
    const s = await createSupplier({ code: "CSVPO", name: "Möbel & Söhne" });
    const address: AddressSnapshot = { ...ADDRESS, name: '=HYPERLINK("http://boese.example","Klick")', company: "Rossi; Figli \"SRL\"" };
    const order = await addOrder(
      [
        { supplierId: s.id, supplierSku: "Z-2", quantity: 1, unitCostCents: 12345, name: "Tisch; groß" },
        { supplierId: s.id, supplierSku: "Z-1", quantity: 3, unitCostCents: 5, name: "Schraube" },
      ],
      "paid",
      address,
    );
    const poId = (await createPurchaseOrdersForOrder(order.id)).purchaseOrderIds[0] ?? "";
    const po = await poById(poId);

    const csv = await buildPurchaseOrderCsv(poId);
    expect(csv.filename).toBe(`${po.number}.csv`);
    expect(csv.content.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.content.slice(1).split("\r\n");
    expect(lines[0]).toBe(`PO number;${po.number}`);
    expect(lines).toContain("Supplier;Möbel & Söhne");
    // Formel-Injektion wird entschaerft, Sonderzeichen werden korrekt maskiert
    expect(lines).toContain(`Name;"'=HYPERLINK(""http://boese.example"",""Klick"")"`);
    expect(lines).toContain(`Company;"Rossi; Figli ""SRL"""`);
    expect(lines).toContain("Street;Via Roma 12");
    expect(lines).toContain("Postal code;20121");
    expect(lines).toContain("City;Milano");
    expect(lines).toContain("Province;MI");
    expect(lines).toContain("Country;IT");
    expect(lines).toContain("Phone;+39 333 1234567");
    const head = lines.indexOf("Supplier SKU;Description;Quantity;Unit cost");
    expect(head).toBeGreaterThan(0);
    expect(lines[head + 1]).toBe("Z-1;Schraube;3;0,05");
    expect(lines[head + 2]).toBe('Z-2;"Tisch; groß";1;123,45');
    expect(lines).toContain("Total cost;123,60");
  });
});

/* ------------------------------------------------------------------ */

describe("Sendungen", () => {
  it("recordShipment legt die Sendung an, setzt die PO auf shipped und informiert das Bestellmodul", async () => {
    const s = await createSupplier({ code: "SHIP1", name: "Versand" });
    const order = await addOrder([{ supplierId: s.id, supplierSku: "V-1", quantity: 1, unitCostCents: 400 }]);
    const poId = (await createPurchaseOrdersForOrder(order.id)).purchaseOrderIds[0] ?? "";

    const { shipmentId } = await recordShipment({ purchaseOrderId: poId, carrier: "bartolini", trackingNumber: "123456789012" });

    const [shipment] = await db.select().from(shipments).where(eq(shipments.id, shipmentId));
    expect(shipment).toMatchObject({
      orderId: order.id,
      purchaseOrderId: poId,
      carrier: "BRT",
      trackingNumber: "123456789012",
      trackingUrl: "https://vas.brt.it/vas/sped_det_show.hsm?referer=sped_numspe_par.htm&Nspediz=123456789012",
    });
    // Die PO war nie als gesendet markiert: das wird nachgeholt, inklusive Kostenbuchung.
    expect(await poById(poId)).toMatchObject({ status: "shipped", sentVia: "manual" });
    expect((await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, poId))).map((l) => l.amountCents)).toEqual([-400]);
    expect(mocks.onShipmentRecorded).toHaveBeenCalledExactlyOnceWith(order.id, shipmentId);

    // Dieselbe Sendungsnummer wird nicht doppelt erfasst.
    const again = await recordShipment({ purchaseOrderId: poId, carrier: "BRT", trackingNumber: "123456789012" });
    expect(again.shipmentId).toBe(shipmentId);
    expect(await db.select().from(shipments).where(eq(shipments.purchaseOrderId, poId))).toHaveLength(1);

    await expectDomainError(recordShipment({ purchaseOrderId: poId, trackingUrl: "javascript:alert(1)" }), "validation_error");
    await expectDomainError(recordShipment({ purchaseOrderId: "00000000-0000-4000-8000-000000000000" }), "purchase_order_not_found");
  });

  it("importTrackingCsv ordnet ueber PO-Nummer oder Lieferantenreferenz zu und berichtet je Zeile", async () => {
    const s = await createSupplier({ code: "TRACK1", name: "Tracking" });
    const other = await createSupplier({ code: "TRACK2", name: "Anderer" });
    const mk = async (supplierId: string) => {
      const order = await addOrder([{ supplierId, supplierSku: "T-1", quantity: 1, unitCostCents: 100 }]);
      const id = (await createPurchaseOrdersForOrder(order.id)).purchaseOrderIds[0] ?? "";
      return { order, po: await poById(id) };
    };
    const one = await mk(s.id);
    const two = await mk(s.id);
    const three = await mk(s.id);
    const foreign = await mk(other.id);
    await markPurchaseOrderSentManually(two.po.id, "SUP-REF-77");
    await cancelPurchaseOrder(three.po.id);

    const csv = [
      "Order Number;Corriere;Tracking Number;Tracking URL;Data spedizione",
      `${one.po.number.toLowerCase()};DHL Express;JD0146 0000 1234;;28/11/2026`,
      "sup-ref-77;Corriere Locale;LOC-55;https://tracking.locale.example/LOC-55;2026-11-29",
      `${foreign.po.number};GLS;G-1;;`,
      "PO-0000-999999;GLS;G-2;;",
      `${one.po.number};DHL;;;`,
      `${three.po.number};UPS;1Z999;;`,
      `${one.po.number};DHL;JD014600001234;;`,
    ].join("\r\n");

    const report = await importTrackingCsv(s.id, csv);

    expect(report.columns).toEqual({ reference: "Order Number", carrier: "Corriere", tracking: "Tracking Number", url: "Tracking URL", shippedAt: "Data spedizione" });
    expect(report.rows).toBe(7);
    expect(report.created).toBe(2);
    expect(report.duplicates).toBe(1);
    expect(report.errors.map((e) => e.line)).toEqual([4, 5, 6, 7]);
    expect(report.errors[0]?.message).toMatch(/keine Lieferantenbestellung/);
    expect(report.errors[2]?.message).toMatch(/weder Sendungsnummer noch Tracking-URL/);
    expect(report.errors[3]?.message).toMatch(/storniert/);
    expect(report.shipments.map((x) => x.purchaseOrderNumber)).toEqual([one.po.number, two.po.number]);

    const [s1] = await db.select().from(shipments).where(eq(shipments.purchaseOrderId, one.po.id));
    expect(s1).toMatchObject({ carrier: "DHL", trackingNumber: "JD0146 0000 1234" });
    expect(s1?.trackingUrl).toBe("https://www.dhl.com/global-en/home/tracking.html?tracking-id=JD014600001234&submit=1");
    expect(s1?.shippedAt.toISOString().slice(0, 10)).toBe("2026-11-28");
    const [s2] = await db.select().from(shipments).where(eq(shipments.purchaseOrderId, two.po.id));
    expect(s2).toMatchObject({ carrier: "Corriere Locale", trackingNumber: "LOC-55", trackingUrl: "https://tracking.locale.example/LOC-55" });

    expect((await poById(one.po.id)).status).toBe("shipped");
    expect((await poById(two.po.id)).status).toBe("shipped");
    expect((await poById(foreign.po.id)).status).toBe("pending");
    expect(await db.select().from(shipments).where(eq(shipments.purchaseOrderId, foreign.po.id))).toHaveLength(0);
    expect(mocks.onShipmentRecorded).toHaveBeenCalledWith(one.order.id, expect.any(String));
    expect(mocks.onShipmentRecorded).toHaveBeenCalledWith(two.order.id, expect.any(String));

    await expectDomainError(importTrackingCsv(s.id, "foo,bar\n1,2\n"), "tracking_columns_missing");
    const detail = await getPurchaseOrder(one.po.id);
    expect(detail?.shipments).toHaveLength(1);
    expect(detail?.items).toHaveLength(1);
    expect(detail?.shippingAddress.city).toBe("Milano");
  });
});

describe("Aufraeumen der Testdaten", () => {
  it("hat keine Jobs ohne Typ und keine doppelten PO-Nummern erzeugt", async () => {
    const all = await db.select({ number: purchaseOrders.number }).from(purchaseOrders).where(like(purchaseOrders.number, "PO-%"));
    expect(new Set(all.map((p) => p.number)).size).toBe(all.length);
    const dupes = await db.select().from(jobs).where(and(eq(jobs.type, "supplier.send_purchase_order")));
    expect(new Set(dupes.map((j) => j.dedupeKey)).size).toBe(dupes.length);
  });
});
