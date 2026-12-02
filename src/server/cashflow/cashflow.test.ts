import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { controlEvents, disputes, f24Drafts, payments, payouts, purchaseOrders, stripeBalanceSnapshots, type F24Line } from "@/db/schema";
import { recordLedgerEntry } from "@/server/accounting";
import { closeDb, createTestDb } from "@/db/testing";
import type { TaxEstimate } from "@/server/contracts";
import { setControlDependenciesForTesting } from "@/server/control/deps";
import { seedKnownLiquidity, seedPurchaseOrder, seedSupplier, seedVariant, TEST_STRIPE_KEY } from "@/server/control/test-helpers";
import { updateSettings } from "@/server/settings";
import { getCashflow } from "./index";

let db: Awaited<ReturnType<typeof createTestDb>>;

beforeEach(async () => {
  db = await createTestDb();
  delete process.env.STRIPE_SECRET_KEY;
  setControlDependenciesForTesting({ notify: null, pricing: null, taxCenter: null, ops: null });
});

afterAll(async () => {
  setControlDependenciesForTesting(null);
  delete process.env.STRIPE_SECRET_KEY;
  await closeDb();
});

const estimate = (amountCents: number | null): TaxEstimate => ({ estimate: true, year: 2026, amountCents, basis: [], unknown: [], notes: [] });

describe("getCashflow", () => {
  it("ohne Stripe und ohne Kontoauszug: alles Unbekannte bleibt null und wird ausgewiesen", async () => {
    const cf = await getCashflow();
    expect(cf.sources.stripe).toBe("not_connected");
    expect(cf.pendingCents).toBeNull();
    expect(cf.availableCents).toBeNull();
    expect(cf.inTransitCents).toBeNull();
    expect(cf.inBankCents).toBeNull();
    expect(cf.freeCents).toBeNull();
    expect(cf.reserves.configured).toBe(false);
    expect(cf.unknown).toEqual(expect.arrayContaining(["pendingCents", "availableCents", "inTransitCents", "inBankCents", "reserves", "freeCents"]));
    expect(cf.paidCents).toBe(0);
    expect(cf.forecast).toEqual({ forecast: true, expectedStripeInflowCents: null });
  });

  it("trennt Betraege und rechnet frei verfuegbar = Bank + Stripe verfuegbar - Ruecklagen", async () => {
    await seedKnownLiquidity({ availableCents: 40_000, pendingCents: 7_000, bankCents: 100_000 });
    await db.insert(payouts).values({ stripePayoutId: "po_transit", amountCents: 12_345, status: "in_transit", livemode: false });
    await db.insert(payouts).values({ stripePayoutId: "po_paid", amountCents: 9_999, status: "paid", livemode: false });
    // Offene Lieferantenbestellung (10,00 EUR) und Zahlung des Kunden (36,60 EUR).
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id, { costCents: 1000 });
    await seedPurchaseOrder({ supplier, variant, orderCreatedAt: new Date() });
    await db.insert(disputes).values({ stripeDisputeId: "dp_open", amountCents: 2_500, status: "needs_response" });
    await db.insert(disputes).values({ stripeDisputeId: "dp_won", amountCents: 9_000, status: "won" });
    await updateSettings({ reserves: { taxReserveBp: 1500, socialReserveBp: 2448, refundReserveBp: 500, chargebackReserveBp: 0, fixedCostsMonthlyCents: 5_000 } });

    const cf = await getCashflow();
    expect(cf.sources.stripe).toBe("connected");
    expect(cf.paidCents).toBe(3660);
    expect(cf.pendingCents).toBe(7_000);
    expect(cf.availableCents).toBe(40_000);
    expect(cf.inTransitCents).toBe(12_345);
    expect(cf.inBankCents).toBe(100_000);
    expect(cf.reserves).toMatchObject({
      purchaseOrdersCents: 1000,
      openDisputesCents: 2_500,
      chargebackCents: 2_500,
      fixedCostsCents: 5_000,
      taxCents: 450, // 15 % von 30,00 EUR netto
      socialCents: 734, // 24,48 % von 30,00 EUR
      refundCents: 183, // 5 % von 36,60 EUR
      configured: true,
      sources: { tax: "settings", social: "settings" },
    });
    expect(cf.reserves.totalCents).toBe(1000 + 2_500 + 5_000 + 450 + 734 + 183);
    expect(cf.freeCents).toBe(40_000 + 100_000 - cf.reserves.totalCents);
    expect(cf.forecast.expectedStripeInflowCents).toBe(7_000 + 12_345);
    expect(cf.unknown).toEqual([]);
  });

  it("nutzt die Schaetzung des TaxCenterModule und zieht gezahlte Steuern nicht doppelt ab", async () => {
    setControlDependenciesForTesting({
      notify: null,
      pricing: null,
      ops: null,
      taxCenter: { estimateTaxReserve: async () => estimate(12_000), estimateInps: async () => estimate(null) },
    });
    const cf = await getCashflow();
    expect(cf.reserves.sources).toEqual({ tax: "tax_center", social: "not_set" });
    expect(cf.reserves.taxCents).toBe(12_000);
    expect(cf.reserves.configured).toBe(false);
  });

  it("ignoriert Momentaufnahmen des anderen Stripe-Modus", async () => {
    process.env.STRIPE_SECRET_KEY = TEST_STRIPE_KEY;
    await db.insert(stripeBalanceSnapshots).values({ availableCents: 999_999, pendingCents: 0, livemode: true });
    const cf = await getCashflow();
    expect(cf.availableCents).toBeNull();
    expect(cf.sources.balanceTakenAt).toBeNull();
  });

  it("validiert den Zeitraum", async () => {
    await expect(getCashflow({ from: new Date("2026-12-02"), to: new Date("2026-12-01") })).rejects.toMatchObject({ code: "validation_error" });
  });
});

describe("Regressionen", () => {
  const line = (taxCode: string, referenceYear: number, debitCents: number, section: F24Line["section"] = "erario", creditCents = 0): F24Line => ({
    section,
    taxCode,
    installment: null,
    referenceYear: String(referenceYear),
    debitCents,
    creditCents,
    description: "test",
  });

  it("C6: nur extern gezahlte Einkommensteuer bzw. INPS des laufenden Jahres mindern die Ruecklagen", async () => {
    const year = Number(new Date().toISOString().slice(0, 4));
    setControlDependenciesForTesting({
      notify: null,
      pricing: null,
      ops: null,
      taxCenter: { estimateTaxReserve: async () => estimate(500_000), estimateInps: async () => estimate(300_000) },
    });
    // F24 im Juni: Saldo Vorjahr 3.000, 1. Acconto 1.500, INPS CP 1.200 (Bezugsjahr), IVA 400.
    await db.insert(f24Drafts).values({
      period: `${year}-06`,
      status: "paid_externally",
      lines: [line("1792", year - 1, 300_000), line("1790", year, 150_000), line("CP", year, 120_000, "inps"), line("CP", year - 1, 50_000, "inps"), line("6031", year, 40_000)],
      totalCents: 660_000,
    });
    // Dieselbe Zahlung zusaetzlich als Journalbuchung tax_payment: darf nicht zusaetzlich abgezogen werden.
    await recordLedgerEntry({ date: new Date(`${year}-01-02T10:00:00Z`), type: "tax_payment", description: "F24", amountCents: -660_000, vatCents: 0, dedupeKey: "cf:f24" });
    const cf = await getCashflow();
    expect(cf.reserves.taxCents).toBe(500_000 - 150_000);
    expect(cf.reserves.socialCents).toBe(300_000 - 120_000);
  });

  it("C12: Test-Zahlungen und Test-Anfechtungen zaehlen im Live-Modus nicht", async () => {
    await seedKnownLiquidity({ availableCents: 40_000, bankCents: 100_000 });
    await updateSettings({ reserves: { refundReserveBp: 1000, chargebackReserveBp: 0 } });
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id, { costCents: 1000 });
    const seeded = await seedPurchaseOrder({ supplier, variant, orderCreatedAt: new Date() });
    const [livePay] = await db.select().from(payments).where(eq(payments.orderId, seeded.orderId));
    const [otherPay] = await db.insert(payments).values({ orderId: seeded.orderId, amountCents: 50_000, status: "succeeded", livemode: true }).returning();
    await db.insert(disputes).values({ stripeDisputeId: "dp_same", amountCents: 1_000, status: "needs_response", paymentId: livePay?.id });
    await db.insert(disputes).values({ stripeDisputeId: "dp_other", amountCents: 7_000, status: "needs_response", paymentId: otherPay?.id });
    // Aktueller Modus: Test (Testschluessel). Live-Datensaetze bleiben aussen vor.
    const cf = await getCashflow();
    expect(cf.paidCents).toBe(3660);
    expect(cf.reserves.refundCents).toBe(366);
    expect(cf.reserves.openDisputesCents).toBe(1_000);
  });

  it("C18: nach dem Saldo-Stichtag uebermittelte Lieferantenbestellungen mindern frei verfuegbar", async () => {
    await seedKnownLiquidity({ availableCents: 0, bankCents: 100_000 });
    // Saldo wurde vor einer Stunde importiert.
    await db.update(controlEvents).set({ createdAt: new Date(Date.now() - 3_600_000) }).where(eq(controlEvents.kind, "bank.statement_balance"));
    await updateSettings({ reserves: { taxReserveBp: 0, socialReserveBp: 0, refundReserveBp: 0, chargebackReserveBp: 0, fixedCostsMonthlyCents: 0 } });
    setControlDependenciesForTesting({
      notify: null,
      pricing: null,
      ops: null,
      taxCenter: { estimateTaxReserve: async () => estimate(0), estimateInps: async () => estimate(0) },
    });
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id, { costCents: 80_000 });
    const first = await seedPurchaseOrder({ supplier, variant, feeCents: null });
    const before = await getCashflow();
    expect(before.reserves.purchaseOrdersCents).toBe(80_000);
    expect(before.freeCents).toBe(20_000);
    // Autopilot uebermittelt die PO: sie verlaesst die offene Ruecklage, der Kontosaldo ist aber unveraendert.
    await db.update(purchaseOrders).set({ status: "sent", sentAt: new Date() }).where(eq(purchaseOrders.id, first.purchaseOrderId));
    const after = await getCashflow();
    expect(after.reserves.purchaseOrdersCents).toBe(0);
    expect(after.reserves.sentAfterBalanceCents).toBe(80_000);
    expect(after.freeCents).toBe(20_000);
    // Vor dem Stichtag gesendete Bestellungen stecken bereits im Saldo.
    await db.update(purchaseOrders).set({ sentAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(purchaseOrders.id, first.purchaseOrderId));
    expect((await getCashflow()).reserves.sentAfterBalanceCents).toBe(0);
  });
});
