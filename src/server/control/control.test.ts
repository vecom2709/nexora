import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { controlEvents, orders, supplierSyncRuns, users, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import type { NotifyModule } from "@/server/contracts";
import { getSettings, shopSettingsSchema, updateSettings } from "@/server/settings";
import { setKillSwitch, setMode, updateLimits } from "./admin";
import { runDailyCheck } from "./daily-check";
import { setControlDependenciesForTesting } from "./deps";
import { getAutomationStats, listControlEvents, recordEvent } from "./events";
import { assertAllowed, assertSalesOpen, blockingReasons, checkPurchaseOrderAllowed, getMode, isSalesOpen } from "./gate";
import { buildRecommendations, type RecommendationInput } from "./recommendations";
import { seedPurchaseOrder, seedSupplier, seedVariant } from "./test-helpers";
import { addDaysToKey, businessDayKey, businessDaysBetween, startOfBusinessDay, startOfBusinessMonth, zonedMidnight } from "./time";

const notifyAdmin = vi.fn<NotifyModule["notifyAdmin"]>(async () => ({ telegram: "not_connected", email: "queued" }));
let db: Awaited<ReturnType<typeof createTestDb>>;
let actorId: string;

beforeEach(async () => {
  db = await createTestDb();
  delete process.env.STRIPE_SECRET_KEY;
  notifyAdmin.mockClear();
  setControlDependenciesForTesting({ notify: { notifyAdmin }, pricing: null, taxCenter: null, ops: null });
  const [user] = await db.insert(users).values({ email: "owner@example.com", role: "owner" }).returning();
  if (!user) throw new Error("Benutzer fehlt");
  actorId = user.id;
});

afterAll(async () => {
  setControlDependenciesForTesting(null);
  await closeDb();
});

const defaults = () => shopSettingsSchema.parse({}).control;

describe("Zeitrechnung (Europe/Rome)", () => {
  it("Tagesbeginn beachtet Sommer- und Winterzeit", () => {
    expect(zonedMidnight(2026, 7, 1).toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(zonedMidnight(2026, 12, 1).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(startOfBusinessDay(new Date("2026-12-01T22:30:00Z")).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(startOfBusinessDay(new Date("2026-12-01T23:30:00Z")).toISOString()).toBe("2026-12-01T23:00:00.000Z");
    expect(startOfBusinessMonth(new Date("2026-11-30T23:30:00Z")).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(businessDayKey(new Date("2026-03-29T00:30:00Z"))).toBe("2026-03-29");
  });

  it("Werktage zwischen zwei Daten", () => {
    expect(businessDaysBetween("2026-11-06", "2026-11-09")).toBe(1);
    expect(businessDaysBetween("2026-11-09", "2026-11-06")).toBe(1);
    expect(businessDaysBetween("2026-11-02", "2026-11-02")).toBe(0);
    expect(businessDaysBetween("2026-11-02", "2026-11-06")).toBe(4);
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("blockingReasons (rein)", () => {
  it("Standard (manual, Limits 0): automatische Lieferantenbestellung gesperrt, manuelle frei", () => {
    const c = defaults();
    expect(blockingReasons(c, "purchase_order.send", { automatic: true, amountCents: 100 })).toEqual(["mode_manual", "limit_not_configured"]);
    expect(blockingReasons(c, "purchase_order.send", { automatic: false, amountCents: 100 })).toEqual([]);
  });

  it("Not-Aus sperrt auch manuelle Handlungen des jeweiligen Bereichs", () => {
    const c = { ...defaults(), killSwitches: { purchaseOrders: true, sales: true, adSpend: true } };
    expect(blockingReasons(c, "purchase_order.send", {})).toEqual(["killswitch_purchase_orders"]);
    expect(blockingReasons(c, "sales.checkout", {})).toEqual(["killswitch_sales"]);
    expect(blockingReasons(c, "ad.spend", {})).toEqual(["killswitch_ad_spend"]);
  });

  it("Autopilot: Limits, Hoechstbetrag, Tages- und Monatsausgaben", () => {
    const c = { ...defaults(), mode: "autopilot" as const, limits: { dailySpendCents: 1000, monthlySpendCents: 5000, maxPurchaseOrderCents: 800, minLiquidityReserveCents: 0 } };
    expect(blockingReasons(c, "purchase_order.send", { automatic: true, amountCents: 500 }, { todayCents: 0, monthCents: 0 })).toEqual([]);
    expect(blockingReasons(c, "purchase_order.send", { automatic: true, amountCents: 900 }, { todayCents: 200, monthCents: 4500 })).toEqual([
      "max_purchase_order_exceeded",
      "daily_limit_exceeded",
      "monthly_limit_exceeded",
    ]);
  });

  it("Preis- und Sortimentsaenderungen: automatisch nur im Autopiloten; Deaktivierung ab semi", () => {
    const semi = { ...defaults(), mode: "semi" as const };
    expect(blockingReasons(semi, "price.adjust", { automatic: true })).toEqual(["mode_semi"]);
    expect(blockingReasons(semi, "product.deactivate", { automatic: true })).toEqual([]);
    expect(blockingReasons(defaults(), "product.deactivate", { automatic: true })).toEqual(["mode_manual"]);
    expect(blockingReasons(defaults(), "price.adjust", { automatic: false })).toEqual([]);
  });
});

describe("assertAllowed / assertSalesOpen", () => {
  it("Not-Aus Verkaeufe sperrt die Kasse und wird protokolliert", async () => {
    await expect(assertAllowed("sales.checkout")).resolves.toBeUndefined();
    await expect(assertSalesOpen()).resolves.toBeUndefined();
    expect(await isSalesOpen()).toBe(true);

    await setKillSwitch("sales", true, actorId);
    await expect(assertAllowed("sales.checkout", { entity: "cart", entityId: "c1" })).rejects.toMatchObject({
      code: "control_blocked",
      details: { kind: "sales.checkout", reasons: ["killswitch_sales"] },
    });
    await expect(assertSalesOpen()).rejects.toMatchObject({ code: "sales_paused" });
    expect(await isSalesOpen()).toBe(false);
    const blocked = await db.select().from(controlEvents).where(eq(controlEvents.kind, "sales.blocked"));
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ entity: "cart", entityId: "c1", severity: "warning" });
  });

  it("Werbeausgaben: automatisch nur im Autopiloten mit Limits", async () => {
    await expect(assertAllowed("ad.spend", { automatic: true, amountCents: 1000 })).rejects.toMatchObject({ code: "control_blocked" });
    await updateSettings({ control: { mode: "autopilot", limits: { dailySpendCents: 5000, monthlySpendCents: 50_000 } } });
    await expect(assertAllowed("ad.spend", { automatic: true, amountCents: 1000 })).resolves.toBeUndefined();
  });

  it("validiert die Handlungsart", async () => {
    await expect(assertAllowed("unknown.kind" as never)).rejects.toMatchObject({ code: "validation_error" });
  });
});

describe("Einstellungen und Ereignisprotokoll", () => {
  it("Modus, Not-Aus und Limits aendern schreibt Ereignisse mit Akteur", async () => {
    expect(await getMode()).toBe("manual");
    await setMode("autopilot", actorId);
    await setMode("autopilot", actorId); // unveraendert: kein zweites Ereignis
    await setKillSwitch("purchaseOrders", true, actorId);
    await updateLimits(
      { dailySpendCents: 10_000, monthlySpendCents: 100_000, maxPurchaseOrderCents: 5_000, minLiquidityReserveCents: 20_000, purchaseOrdersAboveCents: 2_500, newProductsRequireApproval: false },
      actorId,
    );
    const s = await getSettings();
    expect(s.control).toMatchObject({
      mode: "autopilot",
      killSwitches: { purchaseOrders: true, sales: false, adSpend: false },
      limits: { dailySpendCents: 10_000, monthlySpendCents: 100_000, maxPurchaseOrderCents: 5_000, minLiquidityReserveCents: 20_000 },
      requireApproval: { purchaseOrdersAboveCents: 2_500, newProducts: false },
    });
    const events = await listControlEvents();
    expect(events.items.map((e) => e.kind)).toEqual(["limits.changed", "killswitch.enabled", "mode.changed"]);
    expect(events.items.every((e) => e.actorId === actorId)).toBe(true);
    expect((await listControlEvents({ kind: "killswitch." })).total).toBe(1);
    expect((await listControlEvents({ severity: "critical" })).items[0]?.kind).toBe("killswitch.enabled");

    await expect(updateLimits({ dailySpendCents: -1 } as never, actorId)).rejects.toMatchObject({ code: "validation_error" });
    await expect(setMode("turbo" as never, actorId)).rejects.toMatchObject({ code: "validation_error" });
  });

  it("recordEvent entfernt Geheimnisse aus der Meldung; Statistik zaehlt je Art", async () => {
    await recordEvent({ kind: "purchase_order.auto_sent", message: "Schluessel sk_test_abcdefghijk123 im Text" });
    await recordEvent({ kind: "purchase_order.blocked", severity: "warning", message: "gesperrt" });
    await recordEvent({ kind: "purchase_order.blocked", severity: "warning", message: "gesperrt" });
    const [first] = (await listControlEvents({ kind: "purchase_order.auto_sent" })).items;
    expect(first?.message).not.toContain("sk_test_abcdefghijk123");
    const stats = await getAutomationStats();
    expect(stats.purchaseOrders).toEqual({ autoSent: 1, approved: 0, blocked: 2, manualOverride: 0 });
    expect(stats.bySeverity.warning).toBe(2);
    await expect(recordEvent({ kind: "Ungueltig Art", message: "x" })).rejects.toMatchObject({ code: "validation_error" });
  });
});

describe("checkPurchaseOrderAllowed", () => {
  it("liefert Gruende, Betraege und Positionen; manuelle Freigabe ist ausser beim Not-Aus erlaubt", async () => {
    const supplier = await seedSupplier({ type: "manual", orderEmail: null, lastSyncAt: null });
    const variant = await seedVariant(supplier.id, { stock: 3, costCents: 1200 });
    const s = await seedPurchaseOrder({ supplier, variant, unitCostCents: 1000, unitNetCents: 3000 });
    const auto = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: true });
    expect(auto.allowed).toBe(false);
    expect(auto.requiresApproval).toBe(true);
    expect(auto.reasons).toEqual(["mode_manual", "limit_not_configured", "liquidity_unknown", "stock_unknown", "price_increased"]);
    expect(auto.amounts).toMatchObject({ storedCents: 1000, currentCents: 1200, revenueNetCents: 3000, orderContributionCents: 3000 - 1200 - 80, pricingContributionCents: null });
    expect(auto.items[0]).toMatchObject({ source: "none", stock: null, currentUnitCostCents: 1200 });
    expect(auto.notes).toContain("pricing_unavailable");

    const manual = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: false });
    expect(manual).toMatchObject({ allowed: true, requiresApproval: false });

    await updateSettings({ control: { killSwitches: { purchaseOrders: true } } });
    const killed = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: false });
    expect(killed).toMatchObject({ allowed: false, requiresApproval: false, reasons: expect.arrayContaining(["killswitch_purchase_orders"]) });

    await expect(checkPurchaseOrderAllowed({ purchaseOrderId: "00000000-0000-4000-8000-000000000000", automatic: true })).rejects.toMatchObject({
      code: "purchase_order_not_found",
    });
  });

  it("C19: ein gescheiterter Feedlauf macht einen alten Feedstand nicht frisch (feed_stale nach letztem Erfolg)", async () => {
    const now = Date.now();
    // Der Import setzt lastSyncAt auch nach dem Fehlschlag auf "jetzt".
    const supplier = await seedSupplier({ type: "csv_feed", lastSyncAt: new Date(now) });
    const variant = await seedVariant(supplier.id, { stock: 5 });
    const s = await seedPurchaseOrder({ supplier, variant });
    await db.insert(supplierSyncRuns).values([
      { supplierId: supplier.id, status: "succeeded", startedAt: new Date(now - 3 * 86_400_000 - 60_000), finishedAt: new Date(now - 3 * 86_400_000) },
      { supplierId: supplier.id, status: "failed", error: "HTTP 500", startedAt: new Date(now - 60_000), finishedAt: new Date(now) },
    ]);
    const stale = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: true });
    expect(stale.reasons).toContain("feed_stale");
    expect(stale.items[0]?.feedAgeMinutes).toBeGreaterThanOrEqual(3 * 24 * 60);

    // Danach erfolgreicher Lauf: wieder frisch.
    await db.insert(supplierSyncRuns).values({ supplierId: supplier.id, status: "succeeded", startedAt: new Date(now - 30_000), finishedAt: new Date(now) });
    const fresh = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: true });
    expect(fresh.reasons).not.toContain("feed_stale");

    // API-Lieferant, dessen Katalogabgleich nie gelungen ist: Bestand unbekannt statt "frischer Feed".
    const api = await seedSupplier({ type: "api", lastSyncAt: new Date(now) });
    const apiVariant = await seedVariant(api.id, { stock: 5 });
    const apiPo = await seedPurchaseOrder({ supplier: api, variant: apiVariant });
    await db.insert(supplierSyncRuns).values({ supplierId: api.id, status: "failed", error: "timeout", startedAt: new Date(now - 60_000), finishedAt: new Date(now) });
    const apiCheck = await checkPurchaseOrderAllowed({ purchaseOrderId: apiPo.purchaseOrderId, automatic: true });
    expect(apiCheck.reasons).toContain("stock_unknown");
    expect(apiCheck.items[0]).toMatchObject({ source: "none", stock: null });
  });

  it("C20: nach einem Feedabgleich wird die eigene Bestellmenge nicht doppelt abgezogen", async () => {
    // Lieferant hat 1 Stueck, Bestellung ueber 1 Stueck (PO offen) -> Feedimport schreibt 1 - 1 = 0.
    const supplier = await seedSupplier({ type: "csv_feed", lastSyncAt: new Date() });
    const variant = await seedVariant(supplier.id, { stock: 0 });
    const s = await seedPurchaseOrder({ supplier, variant, quantity: 1, orderCreatedAt: new Date(Date.now() - 60 * 60_000) });
    const enough = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: true });
    expect(enough.reasons).not.toContain("stock_insufficient");
    expect(enough.reasons).not.toContain("feed_stale");

    // Weitere offene Reservierungen uebersteigen den Lieferantenbestand -> negativer Wert -> Sperre.
    await db.update(variants).set({ stock: -1 }).where(eq(variants.id, variant.id));
    const short = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: true });
    expect(short.reasons).toContain("stock_insufficient");
  });

  it("C21: Deckungsbeitrag zieht den Rabatt nicht doppelt ab und rechnet den Versand voll an", async () => {
    // Artikel netto 100,00 vor Rabatt, Rabatt 20,00 (Position gespeichert mit 80,00), Versand netto 10,00, EK 60,00.
    const supplier = await seedSupplier({ type: "manual", orderEmail: null, lastSyncAt: null });
    const variant = await seedVariant(supplier.id, { costCents: 6000 });
    const s = await seedPurchaseOrder({ supplier, variant, unitNetCents: 8000, unitCostCents: 6000, feeCents: 80 });
    await db.update(orders).set({ itemsNetCents: 10_000, discountNetCents: 2000, shippingNetCents: 1000 }).where(eq(orders.id, s.orderId));
    const check = await checkPurchaseOrderAllowed({ purchaseOrderId: s.purchaseOrderId, automatic: true });
    expect(check.amounts.revenueNetCents).toBe(10_000 - 2000 + 1000);
    expect(check.amounts.orderContributionCents).toBe(9000 - 6000 - 80);
    expect(check.reasons).not.toContain("margin_negative");
  });
});

describe("Tagespruefung", () => {
  it("protokolliert einmal je Tag und benachrichtigt bei Warnungen", async () => {
    await setKillSwitch("adSpend", true, actorId);
    const first = await runDailyCheck({ date: "2026-12-02" });
    expect(first.alreadyDone).toBe(false);
    expect(first.findings.map((f) => f.code)).toEqual(expect.arrayContaining(["killswitch_active", "reserves_not_configured", "liquidity_unknown", "bank_import_stale"]));
    expect(notifyAdmin).toHaveBeenCalledWith("control_daily_check", expect.objectContaining({ date: "2026-12-02" }));
    const again = await runDailyCheck({ date: "2026-12-02" });
    expect(again.alreadyDone).toBe(true);
    expect(await db.select().from(controlEvents).where(eq(controlEvents.kind, "control.daily_check"))).toHaveLength(1);
    await expect(runDailyCheck({ date: "2026-02-30" })).rejects.toMatchObject({ code: "validation_error" });
  });
});

describe("Handlungsempfehlungen (regelbasiert)", () => {
  const base: RecommendationInput = {
    control: shopSettingsSchema.parse({}).control,
    stripeMode: "live",
    cashflow: { freeCents: 100_000, reservesConfigured: true, balanceTakenAt: new Date(), stripeBalanceStale: false, bankImportedAt: new Date() },
    pendingPurchaseOrders: 0,
    openDisputes: 0,
    unmatchedPayouts: 0,
    lossProducts: 0,
    unprofitableVariants: 0,
    ordersWithoutFee: 0,
    deadJobs: 0,
    missingHandlers: 0,
    returnRateBp: null,
    now: new Date(),
  };

  it("ohne Auffaelligkeiten keine Empfehlung", () => {
    expect(buildRecommendations(base)).toEqual([]);
  });

  it("sortiert nach Dringlichkeit und nennt Zahlen", () => {
    const recs = buildRecommendations({
      ...base,
      stripeMode: "unconfigured",
      control: { ...base.control, mode: "autopilot", killSwitches: { purchaseOrders: false, sales: true, adSpend: false } },
      cashflow: { ...base.cashflow!, reservesConfigured: false, bankImportedAt: null },
      pendingPurchaseOrders: 2,
      openDisputes: 1,
      returnRateBp: 1500,
    });
    expect(recs.map((r) => r.code)).toEqual([
      "killswitch_active",
      "stripe_not_connected",
      "disputes_open",
      "bank_never_imported",
      "reserves_not_configured",
      "automation_without_limits",
      "purchase_orders_waiting",
      "return_rate_high",
    ]);
    expect(recs.find((r) => r.code === "purchase_orders_waiting")?.params).toEqual({ count: 2 });
    expect(recs.find((r) => r.code === "return_rate_high")?.params).toEqual({ rate: "15.0" });
  });
});
