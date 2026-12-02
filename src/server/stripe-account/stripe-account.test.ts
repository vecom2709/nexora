import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { eq } from "drizzle-orm";
import { controlEvents, disputes, payouts, stripeBalanceSnapshots } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import type { NotifyModule } from "@/server/contracts";
import { setControlDependenciesForTesting } from "@/server/control/deps";
import { seedPurchaseOrder, seedSupplier, seedVariant, TEST_STRIPE_KEY } from "@/server/control/test-helpers";
import { setStripeClientForTesting } from "@/server/payments/client";

const registered = vi.hoisted(() => ({ handlers: [] as string[], recurring: [] as string[] }));
vi.mock("@/server/jobs", () => ({
  enqueueJob: vi.fn(async () => undefined),
  registerJobHandler: (type: string) => registered.handlers.push(type),
  registerRecurringTask: (name: string) => registered.recurring.push(name),
}));

import { enqueueJob } from "@/server/jobs";
import { getStripeAccountOverview, scheduleStripeSyncs, syncBalance, syncDisputes, syncPayouts, upsertPayoutFromStripe } from "./index";

const notifyAdmin = vi.fn<NotifyModule["notifyAdmin"]>(async () => ({ telegram: "disabled", email: "queued" }));
let db: Awaited<ReturnType<typeof createTestDb>>;

function list<T>(items: T[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const item of items) yield item;
    },
  };
}

const fake = {
  balance: { retrieve: vi.fn() },
  payouts: { list: vi.fn() },
  disputes: { list: vi.fn() },
};

beforeEach(async () => {
  db = await createTestDb();
  delete process.env.STRIPE_SECRET_KEY;
  notifyAdmin.mockClear();
  vi.mocked(enqueueJob).mockClear();
  fake.balance.retrieve.mockReset();
  fake.payouts.list.mockReset();
  fake.disputes.list.mockReset();
  setStripeClientForTesting(fake as unknown as Stripe);
  setControlDependenciesForTesting({ notify: { notifyAdmin }, pricing: null, taxCenter: null, ops: null });
});

afterAll(async () => {
  setStripeClientForTesting(null);
  setControlDependenciesForTesting(null);
  delete process.env.STRIPE_SECRET_KEY;
  await closeDb();
});

describe("ohne Stripe-Schluessel", () => {
  it("meldet not_connected, ruft Stripe nicht auf und plant keine Jobs", async () => {
    expect(await syncBalance()).toEqual({ status: "not_connected" });
    expect(await syncPayouts()).toEqual({ status: "not_connected" });
    expect(await syncDisputes()).toEqual({ status: "not_connected" });
    expect(fake.balance.retrieve).not.toHaveBeenCalled();
    expect(await scheduleStripeSyncs(new Date())).toBe(0);
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  it("registriert Handler fuer alle drei Jobtypen und eine wiederkehrende Aufgabe", () => {
    expect(registered.handlers).toEqual(expect.arrayContaining(["stripe.sync_balance", "stripe.sync_payouts", "stripe.sync_disputes"]));
    expect(registered.recurring).toContain("stripe.account_sync");
  });
});

describe("mit Testschluessel", () => {
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = TEST_STRIPE_KEY;
  });

  it("syncBalance schreibt eine EUR-Momentaufnahme", async () => {
    fake.balance.retrieve.mockResolvedValue({
      livemode: false,
      available: [
        { amount: 12_000, currency: "eur" },
        { amount: 500, currency: "usd" },
      ],
      pending: [{ amount: 3_400, currency: "eur" }],
    });
    expect(await syncBalance()).toEqual({ status: "ok", count: 1 });
    const [snap] = await db.select().from(stripeBalanceSnapshots);
    expect(snap).toMatchObject({ availableCents: 12_000, pendingCents: 3_400, livemode: false, currency: "EUR" });
    const overview = await getStripeAccountOverview();
    expect(overview.latestBalance?.availableCents).toBe(12_000);
    expect(overview.balanceHistory).toHaveLength(1);
  });

  it("Stripe-Fehler werden zu stripe_sync_failed ohne Schluessel im Text", async () => {
    fake.balance.retrieve.mockRejectedValue(new Error("Invalid API Key provided: sk_test_abcdefghijklmnop"));
    await expect(syncBalance()).rejects.toMatchObject({ code: "stripe_sync_failed" });
    try {
      await syncBalance();
    } catch (e) {
      expect((e as Error).message).not.toContain("sk_test_abcdefghijklmnop");
    }
  });

  it("syncPayouts ist idempotent, erkennt Statuswechsel und meldet fehlgeschlagene Auszahlungen", async () => {
    const base = { object: "payout", currency: "eur", livemode: false, created: 1_790_000_000, arrival_date: 1_790_200_000 };
    fake.payouts.list.mockReturnValue(list([{ ...base, id: "po_1", amount: 10_000, status: "in_transit" }]));
    expect(await syncPayouts({ since: new Date("2026-01-01") })).toEqual({ status: "ok", count: 1 });
    fake.payouts.list.mockReturnValue(list([{ ...base, id: "po_1", amount: 10_000, status: "failed" }]));
    expect(await syncPayouts()).toEqual({ status: "ok", count: 1 });
    const rows = await db.select().from(payouts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "failed", amountCents: 10_000, currency: "EUR" });
    expect(notifyAdmin).toHaveBeenCalledWith("payout_failed", expect.objectContaining({ payoutId: "po_1", previousStatus: "in_transit" }));
    expect(await db.select().from(controlEvents).where(eq(controlEvents.kind, "stripe.payout_failed"))).toHaveLength(1);
    const call = fake.payouts.list.mock.calls[1]?.[0] as { created: { gte: number } };
    expect(call.created.gte).toBeLessThan(1_790_000_000);

    // Webhook-Pfad (gleiche Funktion): unveraenderter Status loest nichts erneut aus.
    notifyAdmin.mockClear();
    const again = await upsertPayoutFromStripe({ ...base, id: "po_1", amount: 10_000, status: "failed" } as Stripe.Payout);
    expect(again).toMatchObject({ inserted: false, statusChanged: false });
    expect(notifyAdmin).not.toHaveBeenCalled();
  });

  it("syncDisputes verknuepft Zahlung und Bestellung, benachrichtigt nur bei neuen Anfechtungen", async () => {
    const supplier = await seedSupplier();
    const variant = await seedVariant(supplier.id);
    const seeded = await seedPurchaseOrder({ supplier, variant });
    const chargeId = `ch_ctrl_${seeded.orderNumber.split("-").pop()}`;
    const dispute = {
      id: "dp_1",
      object: "dispute",
      amount: 3660,
      currency: "eur",
      reason: "fraudulent",
      status: "needs_response",
      charge: chargeId,
      payment_intent: null,
      created: 1_790_000_000,
      livemode: false,
      evidence_details: { due_by: 1_791_000_000 },
    };
    fake.disputes.list.mockReturnValue(list([dispute]));
    expect(await syncDisputes()).toEqual({ status: "ok", count: 1 });
    fake.disputes.list.mockReturnValue(list([{ ...dispute, status: "won" }]));
    await syncDisputes();
    const [row] = await db.select().from(disputes);
    expect(row).toMatchObject({ stripeDisputeId: "dp_1", orderId: seeded.orderId, status: "won", amountCents: 3660 });
    expect(row?.closedAt).not.toBeNull();
    expect(notifyAdmin).toHaveBeenCalledTimes(1);
    expect(notifyAdmin).toHaveBeenCalledWith("dispute_created", expect.objectContaining({ disputeId: "dp_1", orderId: seeded.orderId }));
    const overview = await getStripeAccountOverview();
    expect(overview.openDisputes).toEqual({ count: 0, amountCents: 0 });
    expect(overview.disputes[0]?.orderNumber).toBe(seeded.orderNumber);
  });

  it("plant Abgleiche je Zeitfenster genau einmal (dedupeKey)", async () => {
    const now = new Date("2026-12-02T10:17:00Z");
    expect(await scheduleStripeSyncs(now)).toBe(3);
    const keys = vi.mocked(enqueueJob).mock.calls.map((c) => (c[2] as { dedupeKey: string }).dedupeKey);
    expect(keys).toEqual(["stripe.sync_balance:2026-12-02T10:00", "stripe.sync_payouts:2026-12-02T10:00", "stripe.sync_disputes:2026-12-02T10:00"]);
  });
});
