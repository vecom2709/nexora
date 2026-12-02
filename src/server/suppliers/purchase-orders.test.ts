import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { controlEvents, jobs, ledgerEntries, purchaseOrders, settings as settingsTable, users, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import type { CostBreakdown, NotifyModule } from "@/server/contracts";
import { DomainError } from "@/server/contracts";
import { setControlDependenciesForTesting } from "@/server/control/deps";
import { enableAutopilot, seedKnownLiquidity, seedPurchaseOrder, seedSupplier, seedVariant } from "@/server/control/test-helpers";
import { updateSettings } from "@/server/settings";
import { approvePurchaseOrder, CONTROL_ERROR_PREFIX, sendPurchaseOrder } from "./purchase-orders";

/**
 * Control Center vor jeder Lieferantenbestellung (sendPurchaseOrder):
 * Not-Aus, Limits, Liquiditaet, gestiegener Einkaufspreis / negativer Deckungsbeitrag, Freigabe.
 */

const notifyAdmin = vi.fn<NotifyModule["notifyAdmin"]>(async () => ({ telegram: "disabled", email: "queued" }));
let db: Awaited<ReturnType<typeof createTestDb>>;

beforeEach(async () => {
  db = await createTestDb();
  delete process.env.STRIPE_SECRET_KEY;
  notifyAdmin.mockClear();
  setControlDependenciesForTesting({ notify: { notifyAdmin }, pricing: null, taxCenter: null, ops: null });
});

afterAll(async () => {
  setControlDependenciesForTesting(null);
  delete process.env.STRIPE_SECRET_KEY;
  await closeDb();
});

async function po(id: string) {
  const [row] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!row) throw new Error("PO fehlt");
  return row;
}

async function eventsFor(id: string) {
  return db.select().from(controlEvents).where(and(eq(controlEvents.entity, "purchase_order"), eq(controlEvents.entityId, id)));
}

/** Alles erfuellt: Autopilot, Limits, Liquiditaet, frischer Feed mit Bestand. */
async function readyScenario(opts: { costCents?: number; unitNetCents?: number } = {}) {
  await enableAutopilot();
  await seedKnownLiquidity({ availableCents: 50_000, bankCents: 100_000 });
  const supplier = await seedSupplier({ lastSyncAt: new Date() });
  const variant = await seedVariant(supplier.id, { stock: 20, costCents: opts.costCents ?? 1000 });
  const seeded = await seedPurchaseOrder({ supplier, variant, unitNetCents: opts.unitNetCents });
  return { supplier, variant, ...seeded };
}

describe("sendPurchaseOrder mit Control Center", () => {
  it("uebermittelt automatisch, wenn alle Pruefungen bestehen (Autopilot)", async () => {
    const s = await readyScenario();
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("sent");
    expect(row.lastError).toBeNull();
    const kinds = (await eventsFor(s.purchaseOrderId)).map((e) => e.kind);
    expect(kinds).toContain("purchase_order.auto_sent");
    // Bestell-Mail eingereiht, Lieferantenkosten verbucht.
    expect(await db.select().from(jobs).where(eq(jobs.type, "email.send"))).toHaveLength(1);
    expect(await db.select().from(ledgerEntries).where(eq(ledgerEntries.purchaseOrderId, s.purchaseOrderId))).toHaveLength(1);
  });

  it("Standard-Einstellungen (manual): automatische Uebermittlung bleibt offen und verlangt Freigabe", async () => {
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id);
    const s = await seedPurchaseOrder({ supplier, variant });
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("pending");
    expect(row.lastError).toContain(CONTROL_ERROR_PREFIX);
    expect(row.lastError).toContain("mode_manual");
    expect(row.lastError).toContain("limit_not_configured");
    expect(row.lastError).toContain("liquidity_unknown");
    expect(await db.select().from(jobs).where(eq(jobs.type, "email.send"))).toHaveLength(0);
  });

  it("Not-Aus: PO bleibt pending mit Grund, Ereignis und Benachrichtigung; auch die Freigabe ist gesperrt", async () => {
    const s = await readyScenario();
    await updateSettings({ control: { killSwitches: { purchaseOrders: true } } });
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("pending");
    expect(row.lastError).toBe(`${CONTROL_ERROR_PREFIX} killswitch_purchase_orders`);
    const blocked = (await eventsFor(s.purchaseOrderId)).filter((e) => e.kind === "purchase_order.blocked");
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.severity).toBe("critical");
    expect(notifyAdmin).toHaveBeenCalledWith("purchase_order_blocked", expect.objectContaining({ purchaseOrderId: s.purchaseOrderId, reasons: ["killswitch_purchase_orders"] }));

    const admin = "00000000-0000-4000-8000-000000000001";
    await expect(approvePurchaseOrder(s.purchaseOrderId, admin)).rejects.toMatchObject({ code: "control_killswitch_active" });
    await expect(sendPurchaseOrder(s.purchaseOrderId, { automatic: false, actorId: admin })).rejects.toBeInstanceOf(DomainError);
    expect((await po(s.purchaseOrderId)).status).toBe("pending");
  });

  it("Tageslimit ueberschritten: keine automatische Uebermittlung", async () => {
    const s = await readyScenario();
    await enableAutopilot({ dailySpendCents: 500 });
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("pending");
    expect(row.lastError).toContain("daily_limit_exceeded");
  });

  it("Hoechstbetrag je Bestellung und Monatslimit werden geprueft", async () => {
    const s = await readyScenario();
    await enableAutopilot({ maxPurchaseOrderCents: 999, monthlySpendCents: 900 });
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.lastError).toContain("max_purchase_order_exceeded");
    expect(row.lastError).toContain("monthly_limit_exceeded");
  });

  it("Liquiditaet fehlt: frei verfuegbar unter Reserve + Bestellbetrag", async () => {
    const s = await readyScenario();
    await enableAutopilot({ minLiquidityReserveCents: 200_000 });
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("pending");
    expect(row.lastError).toContain("liquidity_insufficient");
    const [event] = (await eventsFor(s.purchaseOrderId)).filter((e) => e.kind === "purchase_order.blocked");
    expect(event?.data).toMatchObject({ requiresApproval: true });
  });

  it("Preis gestiegen -> Deckungsbeitrag negativ: Sperre mit beiden Gruenden", async () => {
    const s = await readyScenario({ costCents: 1000, unitNetCents: 3000 });
    // Feed meldet neuen Einkaufspreis 35,00 EUR > Nettoerloes 30,00 EUR.
    await db.update(variants).set({ costCents: 3500 }).where(eq(variants.id, s.variant.id));
    await sendPurchaseOrder(s.purchaseOrderId);
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("pending");
    expect(row.lastError).toContain("price_increased");
    expect(row.lastError).toContain("margin_negative");
  });

  it("nutzt den Deckungsbeitrag des PricingModule (Vollkosten), wenn verfuegbar", async () => {
    const s = await readyScenario();
    const computeCost = vi.fn(async (variantId: string): Promise<CostBreakdown> => ({
      variantId,
      priceCents: 3660,
      netRevenueCents: 3000,
      vatCents: 660,
      purchaseCents: 1000,
      supplierShippingCents: 900,
      paymentFeeCents: 100,
      returnCostCents: 500,
      adCostCents: 900,
      otherCostCents: 0,
      totalCostCents: 3400,
      profitCents: -400,
      marginBp: -1333,
      unknown: [],
      ruleId: null,
    }));
    setControlDependenciesForTesting({ notify: { notifyAdmin }, pricing: { computeCost }, taxCenter: null, ops: null });
    await sendPurchaseOrder(s.purchaseOrderId);
    expect(computeCost).toHaveBeenCalledWith(s.variant.id, expect.objectContaining({ priceCents: expect.any(Number) }));
    expect((await po(s.purchaseOrderId)).lastError).toContain("margin_negative");
  });

  it("Bestand laut frischem Feed reicht nicht: Sperre stock_insufficient; veralteter Feed: feed_stale", async () => {
    const s = await readyScenario();
    // Der Feedabgleich zieht offene Reservierungen ab: 0 = Lieferant deckt genau die eigene Bestellung, < 0 = zu wenig.
    await db.update(variants).set({ stock: -1 }).where(eq(variants.id, s.variant.id));
    await sendPurchaseOrder(s.purchaseOrderId);
    expect((await po(s.purchaseOrderId)).lastError).toContain("stock_insufficient");

    const old = await seedSupplier({ lastSyncAt: new Date(Date.now() - 3 * 86_400_000) });
    const v2 = await seedVariant(old.id, { stock: 50 });
    const s2 = await seedPurchaseOrder({ supplier: old, variant: v2 });
    await sendPurchaseOrder(s2.purchaseOrderId);
    expect((await po(s2.purchaseOrderId)).lastError).toContain("feed_stale");
  });

  it("Freigabe durch die Verwaltung uebermittelt trotz Hinweisen und protokolliert die Uebersteuerung", async () => {
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id);
    const s = await seedPurchaseOrder({ supplier, variant });
    await sendPurchaseOrder(s.purchaseOrderId);
    expect((await po(s.purchaseOrderId)).status).toBe("pending");

    const admin = "00000000-0000-4000-8000-000000000002";
    await approvePurchaseOrder(s.purchaseOrderId, admin, "Kunde wartet");
    const row = await po(s.purchaseOrderId);
    expect(row.status).toBe("sent");
    expect(row.lastError).toBeNull();
    // Akteur ist kein Benutzer: Zeitpunkt wird festgehalten, approved_by bleibt leer (FK auf users).
    expect(row.approvedAt).toBeInstanceOf(Date);
    expect(row.approvedBy).toBeNull();
    const events = await eventsFor(s.purchaseOrderId);
    const approved = events.find((e) => e.kind === "purchase_order.approved");
    expect(approved?.actorId).toBe(admin);
    expect(approved?.data).toMatchObject({ note: "Kunde wartet" });
    expect(events.map((e) => e.kind)).toContain("purchase_order.manual_override");
    // Erneute Freigabe einer bereits uebermittelten PO ist nicht moeglich.
    await expect(approvePurchaseOrder(s.purchaseOrderId, admin)).rejects.toMatchObject({ code: "purchase_order_invalid_status" });
  });

  it("Freigabe setzt approved_by und approved_at an der Lieferantenbestellung", async () => {
    const [user] = await db.insert(users).values({ email: "freigabe@example.com", role: "admin" }).returning();
    if (!user) throw new Error("Benutzer fehlt");
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id);
    const s = await seedPurchaseOrder({ supplier, variant });
    expect(await po(s.purchaseOrderId)).toMatchObject({ approvedBy: null, approvedAt: null });
    const before = Date.now();
    await approvePurchaseOrder(s.purchaseOrderId, user.id);
    const row = await po(s.purchaseOrderId);
    expect(row.approvedBy).toBe(user.id);
    expect(row.approvedAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("semi: automatisch bis zur Freigabeschwelle, darueber Freigabe noetig", async () => {
    const s = await readyScenario();
    await updateSettings({ control: { mode: "semi", requireApproval: { purchaseOrdersAboveCents: 5_000 } } });
    await sendPurchaseOrder(s.purchaseOrderId);
    expect((await po(s.purchaseOrderId)).status).toBe("sent");

    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id, { costCents: 6000, stock: 10 });
    const big = await seedPurchaseOrder({ supplier, variant, unitNetCents: 9000 });
    await sendPurchaseOrder(big.purchaseOrderId);
    const row = await po(big.purchaseOrderId);
    expect(row.status).toBe("pending");
    expect(row.lastError).toContain("approval_threshold");
  });

  it("Einstellungen bleiben unveraendert gespeichert (Regression: keine Seiteneffekte der Pruefung)", async () => {
    const s = await readyScenario();
    const before = await db.select().from(settingsTable);
    await sendPurchaseOrder(s.purchaseOrderId);
    expect(await db.select().from(settingsTable)).toEqual(before);
  });
});
