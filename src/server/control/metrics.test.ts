import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ledgerEntries, purchaseOrders } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { setControlDependenciesForTesting } from "./deps";
import { bucketKeys, getDashboardMetrics, getProductPerformance, getSalesSeries, isoWeekKey, listUnprofitableVariants } from "./metrics";
import { seedPurchaseOrder, seedSupplier, seedVariant } from "./test-helpers";
import { startOfBusinessDay } from "./time";

let db: Awaited<ReturnType<typeof createTestDb>>;

beforeEach(async () => {
  db = await createTestDb();
  setControlDependenciesForTesting({ notify: null, pricing: null, taxCenter: null, ops: null });
});

afterAll(async () => {
  setControlDependenciesForTesting(null);
  await closeDb();
});

describe("Zeitreihen-Hilfen", () => {
  it("ISO-Kalenderwochen und Buckets", () => {
    expect(isoWeekKey("2026-12-31")).toBe("2026-W53");
    expect(isoWeekKey("2027-01-04")).toBe("2027-W01");
    expect(isoWeekKey("2026-01-01")).toBe("2026-W01");
    expect(bucketKeys("2026-11-29", "2026-12-02", "day")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(bucketKeys("2026-11-29", "2026-12-02", "month")).toEqual(["2026-11", "2026-12"]);
    expect(bucketKeys("2026-11-29", "2026-12-02", "week")).toEqual(["2026-W48", "2026-W49"]);
  });
});

describe("Kennzahlen aus echten Daten", () => {
  it("leere Datenbank: Nullwerte, Retourenquote unbekannt, keine Produkte", async () => {
    const m = await getDashboardMetrics();
    expect(m.today.orders).toBe(0);
    expect(m.month.operatingResultCents).toBeNull();
    expect(m.returns.rateBp).toBeNull();
    expect(m.series30d).toHaveLength(30);
    expect(m.topProducts).toEqual([]);
  });

  it("Umsatz, Deckungsbeitrag, Produktperformance und Betriebsergebnis", async () => {
    const supplier = await seedSupplier();
    const good = await seedVariant(supplier.id, { costCents: 1000 });
    const bad = await seedVariant(supplier.id, { costCents: 4000, priceCents: 3660 });
    const now = new Date();
    const a = await seedPurchaseOrder({ supplier, variant: good, quantity: 2, unitNetCents: 3000, feeCents: 120, shippingCostCents: 450, orderCreatedAt: now });
    await seedPurchaseOrder({ supplier, variant: bad, quantity: 1, unitNetCents: 3000, feeCents: 80, orderCreatedAt: now });
    await db.update(purchaseOrders).set({ status: "sent", sentAt: now }).where(eq(purchaseOrders.id, a.purchaseOrderId));
    await db.insert(ledgerEntries).values([
      { date: now.toISOString().slice(0, 10), type: "sale", description: "Verkauf", amountCents: 7320, vatCents: 1320, dedupeKey: "t:sale" },
      { date: now.toISOString().slice(0, 10), type: "supplier_cost", description: "Einkauf", amountCents: -2450, dedupeKey: "t:cost" },
      { date: now.toISOString().slice(0, 10), type: "payout", description: "Auszahlung", amountCents: -5000, dedupeKey: "t:payout" },
    ]);

    const m = await getDashboardMetrics(now);
    expect(m.today.orders).toBe(2);
    expect(m.today.revenueNetCents).toBe(9000);
    // A: 6000 - 2000 Ware - 450 Versand - 120 Gebuehr = 3430; B: 3000 - 4000 - 80 = -1080
    expect(m.today.contributionCents).toBe(3430 - 1080);
    expect(m.month.supplierCostsCents).toBe(2000 + 450);
    expect(m.month.operatingResultCents).toBe(6000 - 2450);
    expect(m.activeCustomers30d).toBe(2);
    expect(m.deliveries.awaitingShipment).toBe(1);
    expect(m.deliveries.openOrders).toBe(2);
    expect(m.topProducts.map((p) => p.grossProfitCents)).toEqual([4000]);
    expect(m.lossProducts.map((p) => p.grossProfitCents)).toEqual([-1000]);
    expect(m.returns).toEqual({ requests90d: 0, paidOrders90d: 2, rateBp: 0 });

    const series = await getSalesSeries({ granularity: "month", from: new Date(now.getTime() - 40 * 86_400_000), to: new Date(now.getTime() + 1000) });
    expect(series.totals.orders).toBe(2);
    expect(series.points.at(-1)?.contributionCents).toBe(2350);

    const perf = await getProductPerformance({ from: startOfBusinessDay(now), to: new Date(now.getTime() + 1000) });
    expect(perf[0]).toMatchObject({ units: 2, revenueNetCents: 6000, cogsCents: 2000, marginBp: 6667 });

    const unprofitable = await listUnprofitableVariants(2200);
    expect(unprofitable.map((u) => u.variantId)).toEqual([bad.id]);
    expect(unprofitable[0]?.netPriceCents).toBe(3000);
  });

  it("lehnt ungueltige Zeitraeume ab", async () => {
    await expect(getSalesSeries({ granularity: "day", from: new Date("2026-12-02"), to: new Date("2026-12-01") })).rejects.toMatchObject({ code: "validation_error" });
  });
});
