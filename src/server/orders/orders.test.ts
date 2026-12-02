import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("@/server/auth", async () => (await import("./test-support")).authMock());
vi.mock("@/server/catalog", async () => (await import("./test-support")).catalogMock());
vi.mock("@/server/jobs", async () => (await import("./test-support")).jobsMock());
vi.mock("@/server/tax", async () => (await import("./test-support")).taxMock());

import { getDb } from "@/db";
import { discountCodes, jobs, ledgerEntries, orderCounters, orders, payments, purchaseOrders, refunds, shipments, users, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { addToCart, applyDiscountCode, createDiscountCode, getCart, placeOrder } from "@/server/checkout";
import { DomainError, type EmailMessage } from "@/server/contracts";
import { updateSettings } from "@/server/settings";
import { checkoutInput, createShippingRateRow, createSupplier, createVariant, jobsOfType, stockOf } from "./test-support";
import {
  adminCancelOrder,
  adminGetOrder,
  adminListOrders,
  assertTransition,
  cancelUnpaidOrder,
  canTransition,
  getDashboardStats,
  getOrderByAccessToken,
  getOrderById,
  listOrdersForUser,
  markDelivered,
  markOrderPaid,
  nextNumber,
  onRefundSucceeded,
  onShipmentRecorded,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  reevaluateShipmentState,
  setInternalNote,
} from "./index";

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

/** Bestellung ueber den echten Checkout: 2 x 24,40 EUR + 6,10 EUR Versand = 54,90 EUR (netto 45,00). */
async function createOrder(opts: { stock?: number; userId?: string; discountCode?: string; supplierId?: string } = {}) {
  const variant = await createVariant({ priceCents: 2440, stock: opts.stock ?? 10, costCents: 1000, supplierId: opts.supplierId ?? null });
  const { cartToken } = await addToCart(null, variant.variantId, 2, "it");
  if (opts.discountCode) await applyDiscountCode(cartToken, opts.discountCode, "it");
  const rateId = await createShippingRateRow({ countries: ["IT"], priceCents: 610 });
  const placed = await placeOrder(checkoutInput(cartToken, rateId, { userId: opts.userId ?? null }));
  return { ...placed, variant, cartToken };
}

async function orderRow(orderId: string) {
  const db = await getDb();
  return (await db.select().from(orders).where(eq(orders.id, orderId)))[0]!;
}

async function pay(orderId: string, amountCents: number, intent = "pi_1") {
  await markOrderPaid({ orderId, stripePaymentIntentId: intent, stripeChargeId: "ch_1", amountCents, method: "card", livemode: false });
}

async function emailJobs(template: string) {
  return (await jobsOfType("email.send")).filter((j) => (j.payload as EmailMessage).template === template);
}

async function addRefund(orderId: string, amountCents: number, status: "pending" | "succeeded" | "failed" = "succeeded") {
  const db = await getDb();
  return (await db.insert(refunds).values({ orderId, amountCents, status }).returning({ id: refunds.id }))[0]!.id;
}

beforeEach(async () => {
  await createTestDb();
  await updateSettings({ shop: { supportEmail: "betrieb@example.com" } });
});
afterAll(async () => {
  await closeDb();
});

describe("Nummernkreis", () => {
  it("vergibt unter Parallelitaet lueckenlose, eindeutige Nummern je Art", async () => {
    const db = await getDb();
    const year = new Date().getFullYear();
    const numbers = await Promise.all(Array.from({ length: 25 }, () => db.transaction((tx) => nextNumber(tx, "order"))));
    expect(new Set(numbers).size).toBe(25);
    expect([...numbers].sort()).toEqual(Array.from({ length: 25 }, (_, i) => `O-${year}-${String(i + 1).padStart(6, "0")}`));

    expect(await nextNumber(db, "purchase_order")).toBe(`PO-${year}-000001`);
    expect(await nextNumber(db, "purchase_order")).toBe(`PO-${year}-000002`);
    expect(await nextNumber(db, "order")).toBe(`O-${year}-000026`);
  });

  it("hinterlaesst bei einem Rollback keine Luecke", async () => {
    const db = await getDb();
    await db.transaction((tx) => nextNumber(tx, "order"));
    await expect(
      db.transaction(async (tx) => {
        await nextNumber(tx, "order");
        throw new Error("abbruch");
      }),
    ).rejects.toThrow("abbruch");
    expect(await db.transaction((tx) => nextNumber(tx, "order"))).toMatch(/-000002$/);
    expect((await db.select().from(orderCounters))[0]?.lastNumber).toBe(2);
  });
});

describe("Statusmaschine", () => {
  it("erlaubt genau die Uebergaenge der Tabelle", () => {
    const allowed: [string, string][] = [];
    for (const from of ORDER_STATUSES) for (const to of ORDER_STATUSES) if (canTransition(from, to)) allowed.push([from, to]);
    expect(allowed).toEqual([
      ["pending_payment", "paid"],
      ["pending_payment", "cancelled"],
      ["paid", "processing"],
      ["paid", "shipped"],
      ["paid", "refunded"],
      ["paid", "partially_refunded"],
      ["processing", "shipped"],
      ["processing", "refunded"],
      ["processing", "partially_refunded"],
      ["shipped", "delivered"],
      ["shipped", "refunded"],
      ["shipped", "partially_refunded"],
      ["delivered", "refunded"],
      ["delivered", "partially_refunded"],
      ["cancelled", "paid"],
      ["refunded", "cancelled"],
      ["partially_refunded", "refunded"],
    ]);
    expect(Object.keys(ORDER_TRANSITIONS).sort()).toEqual([...ORDER_STATUSES].sort());
    expect(() => assertTransition("pending_payment", "paid")).not.toThrow();
    try {
      assertTransition("delivered", "paid");
      expect.unreachable();
    } catch (e) {
      expect((e as DomainError).code).toBe("invalid_transition");
      expect((e as DomainError).details).toEqual({ from: "delivered", to: "paid" });
    }
  });

  it("lehnt unerlaubte Wechsel in den Ablaeufen ab", async () => {
    const { orderId } = await createOrder();
    await expectDomainError(markDelivered(orderId), "invalid_transition");
    await pay(orderId, 5490);
    await expectDomainError(markDelivered(orderId), "invalid_transition");
    expect((await orderRow(orderId)).status).toBe("paid");
    await expectDomainError(markOrderPaid({ orderId: crypto.randomUUID(), stripePaymentIntentId: "pi_x", amountCents: 1, livemode: false }), "order_not_found");
  });
});

describe("markOrderPaid", () => {
  it("setzt paid, legt die Zahlung an, leert den Warenkorb, zaehlt den Rabattcode und reiht Folgejobs ein - genau einmal", async () => {
    const db = await getDb();
    const userId = (await db.insert(users).values({ email: "kunde@example.com" }).returning({ id: users.id }))[0]!.id;
    await createDiscountCode({ code: "WILLKOMMEN", type: "fixed", value: 490 });
    const { orderId, cartToken } = await createOrder({ userId, discountCode: "WILLKOMMEN" });
    const order = await orderRow(orderId);
    expect(order.totalCents).toBe(5000);

    await pay(orderId, 5000);
    await pay(orderId, 5000);
    await Promise.all([pay(orderId, 5000), pay(orderId, 5000)]);

    const paid = await orderRow(orderId);
    expect(paid).toMatchObject({ status: "paid", stripePaymentIntentId: "pi_1" });
    expect(paid.paidAt).toBeInstanceOf(Date);

    const paymentRows = await db.select().from(payments);
    expect(paymentRows).toHaveLength(1);
    expect(paymentRows[0]).toMatchObject({ orderId, stripePaymentIntentId: "pi_1", stripeChargeId: "ch_1", amountCents: 5000, status: "succeeded", method: "card", livemode: false });

    expect((await getCart(cartToken, "it"))?.lines).toHaveLength(0);
    expect((await db.select().from(discountCodes))[0]?.usedCount).toBe(1);

    expect((await jobsOfType("invoice.issue")).map((j) => j.payload)).toEqual([{ orderId }]);
    expect((await jobsOfType("supplier.create_purchase_orders")).map((j) => j.payload)).toEqual([{ orderId }]);
    expect((await jobsOfType("payments.sync_fee")).map((j) => j.payload)).toEqual([{ paymentId: paymentRows[0]!.id }]);
    const mails = await emailJobs("order_confirmation");
    expect(mails).toHaveLength(1);
    expect(mails[0]?.payload).toMatchObject({ to: "mario.rossi@example.com", locale: "it", data: { orderId }, entity: "order", entityId: orderId });
    const all = await db.select().from(jobs);
    expect(all.every((j) => j.dedupeKey !== null)).toBe(true);
  });

  it("uebernimmt eine vom Zahlungsmodul vorbereitete offene Zahlungszeile", async () => {
    const { orderId } = await createOrder();
    const db = await getDb();
    await db.insert(payments).values({ orderId, amountCents: 5490, status: "pending" });
    await pay(orderId, 5490);
    const rows = await db.select().from(payments);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "succeeded", stripePaymentIntentId: "pi_1" });
  });

  it("lehnt abweichende Betraege ab und meldet sie dem Betreiber", async () => {
    const { orderId } = await createOrder();
    const error = await expectDomainError(pay(orderId, 5489), "amount_mismatch");
    expect(error.details).toMatchObject({ expectedCents: 5490, receivedCents: 5489 });
    await expectDomainError(pay(orderId, 5489), "amount_mismatch");

    expect((await orderRow(orderId)).status).toBe("pending_payment");
    const db = await getDb();
    expect(await db.select().from(payments)).toHaveLength(0);
    expect(await jobsOfType("invoice.issue")).toHaveLength(0);
    const alerts = await emailJobs("admin_alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.payload).toMatchObject({ to: "betrieb@example.com", data: { kind: "amount_mismatch", orderId, expectedCents: 5490, receivedCents: 5489 } });
  });

  it("reaktiviert eine wegen Zeitablauf stornierte Bestellung, wenn der Bestand noch reicht", async () => {
    const { orderId, variant } = await createOrder({ stock: 2 });
    await cancelUnpaidOrder(orderId, "timeout");
    expect(await stockOf(variant.variantId)).toBe(2);

    await pay(orderId, 5490);
    const order = await orderRow(orderId);
    expect(order.status).toBe("paid");
    expect(order.cancelledAt).toBeNull();
    expect(await stockOf(variant.variantId)).toBe(0);
    expect(await jobsOfType("invoice.issue")).toHaveLength(1);
    expect(await emailJobs("admin_alert")).toHaveLength(0);
  });

  it("meldet eine spaete Zahlung ohne reservierbaren Bestand und laesst die Bestellung storniert", async () => {
    const { orderId, variant } = await createOrder({ stock: 2 });
    await cancelUnpaidOrder(orderId, "timeout");
    const db = await getDb();
    await db.update(variants).set({ stock: 1 }).where(eq(variants.id, variant.variantId));

    await pay(orderId, 5490);
    await pay(orderId, 5490);
    const order = await orderRow(orderId);
    expect(order).toMatchObject({ status: "cancelled", stripePaymentIntentId: "pi_1", paidAt: null });
    expect(await stockOf(variant.variantId)).toBe(1);
    // Zahlung ist festgehalten, damit sie erstattet werden kann.
    expect(await db.select().from(payments)).toHaveLength(1);
    expect(await jobsOfType("invoice.issue")).toHaveLength(0);
    const alerts = await emailJobs("admin_alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.payload).toMatchObject({ data: { kind: "paid_after_cancellation_no_stock", orderId } });

    // Erstattung der spaeten Zahlung: Bestellung bleibt storniert, Bestand unveraendert.
    const paymentId = (await db.select({ id: payments.id }).from(payments))[0]!.id;
    const refundId = (await db.insert(refunds).values({ orderId, paymentId, amountCents: 5490, status: "succeeded" }).returning({ id: refunds.id }))[0]!.id;
    await onRefundSucceeded(refundId);
    await onRefundSucceeded(refundId);
    expect(await orderRow(orderId)).toMatchObject({ status: "cancelled", refundedCents: 5490, paidAt: null });
    expect(await stockOf(variant.variantId)).toBe(1);
    // Ohne Verkaufsdokument gibt es keine Gutschrift (der Job wuerde nur scheitern). Zahlung und Rueckzahlung sind ein
    // durchlaufender Betrag: keine Erstattungsbuchung ohne Verkauf (sonst Umsatz/Forfettario/OSS zu niedrig).
    expect(await jobsOfType("invoice.credit_note")).toHaveLength(0);
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.orderId, orderId));
    expect(ledger.filter((e) => e.type === "refund" || e.type === "sale")).toHaveLength(0);
    expect(ledger.reduce((sum, e) => sum + e.amountCents, 0)).toBe(0);
    expect((await db.select().from(payments))[0]?.status).toBe("refunded");
    expect(await emailJobs("order_refunded")).toHaveLength(1);
  });

  it("meldet eine zweite Zahlung zu einer bereits bezahlten Bestellung, ohne Folgejobs zu doppeln", async () => {
    const { orderId } = await createOrder();
    await pay(orderId, 5490, "pi_1");
    await pay(orderId, 5490, "pi_2");
    const db = await getDb();
    expect(await db.select().from(payments)).toHaveLength(2);
    expect(await jobsOfType("invoice.issue")).toHaveLength(1);
    expect((await emailJobs("admin_alert"))[0]?.payload).toMatchObject({ data: { kind: "duplicate_payment" } });
    expect((await orderRow(orderId)).stripePaymentIntentId).toBe("pi_1");
  });

  it("die Erstattung einer Doppelzahlung laesst die Bestellung bezahlt und gibt weder Bestand noch Gutschrift frei", async () => {
    const supplierId = await createSupplier();
    const { orderId, variant } = await createOrder({ stock: 5, supplierId });
    await pay(orderId, 5490, "pi_1");
    await pay(orderId, 5490, "pi_2");
    const db = await getDb();
    await db.insert(purchaseOrders).values({ number: "PO-T-DUP", supplierId, orderId, status: "sent" });
    const duplicate = (await db.select().from(payments).where(eq(payments.stripePaymentIntentId, "pi_2")))[0]!;

    // Betreiber erstattet die zweite Zahlung (per Stripe-Dashboard -> syncRefund oder refundOrder mit paymentId).
    const refundId = (await db.insert(refunds).values({ orderId, paymentId: duplicate.id, amountCents: 5490, status: "succeeded" }).returning({ id: refunds.id }))[0]!.id;
    await onRefundSucceeded(refundId);
    await onRefundSucceeded(refundId);

    expect(await orderRow(orderId)).toMatchObject({ status: "paid", refundedCents: 0, stripePaymentIntentId: "pi_1" });
    expect(await stockOf(variant.variantId)).toBe(3);
    expect(await jobsOfType("invoice.credit_note")).toHaveLength(0);
    expect(await emailJobs("order_refunded")).toHaveLength(0);
    expect((await db.select().from(payments).where(eq(payments.id, duplicate.id)))[0]?.status).toBe("refunded");
    expect((await db.select().from(payments).where(eq(payments.stripePaymentIntentId, "pi_1")))[0]?.status).toBe("succeeded");
    const kinds = (await emailJobs("admin_alert")).map((j) => (j.payload as EmailMessage).data.kind);
    expect(kinds).toEqual(["duplicate_payment", "duplicate_payment_refunded"]);

    // Eine spaetere Teilerstattung der Hauptzahlung zaehlt die erstattete Doppelzahlung nicht mit.
    const main = (await db.select().from(payments).where(eq(payments.stripePaymentIntentId, "pi_1")))[0]!;
    const partial = (await db.insert(refunds).values({ orderId, paymentId: main.id, amountCents: 1000, status: "succeeded" }).returning({ id: refunds.id }))[0]!.id;
    await onRefundSucceeded(partial);
    expect(await orderRow(orderId)).toMatchObject({ status: "partially_refunded", refundedCents: 1000 });
    expect(await stockOf(variant.variantId)).toBe(3);
    expect((await jobsOfType("invoice.credit_note")).map((j) => j.payload)).toEqual([{ refundId: partial }]);
    expect(await emailJobs("order_refunded")).toHaveLength(1);
  });
});

describe("cancelUnpaidOrder", () => {
  it("storniert nur unbezahlte Bestellungen, gibt Bestand frei und mailt nicht bei reinem Zeitablauf", async () => {
    const timedOut = await createOrder({ stock: 5 });
    expect(await stockOf(timedOut.variant.variantId)).toBe(3);
    await cancelUnpaidOrder(timedOut.orderId, "timeout");
    await cancelUnpaidOrder(timedOut.orderId, "timeout");
    const cancelled = await orderRow(timedOut.orderId);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(await stockOf(timedOut.variant.variantId)).toBe(5);
    expect(await emailJobs("order_cancelled")).toHaveLength(0);

    const failed = await createOrder({ stock: 5 });
    await cancelUnpaidOrder(failed.orderId, "payment_failed");
    await cancelUnpaidOrder(failed.orderId, "payment_failed");
    expect(await stockOf(failed.variant.variantId)).toBe(5);
    const mails = await emailJobs("order_cancelled");
    expect(mails).toHaveLength(1);
    expect(mails[0]?.payload).toMatchObject({ data: { orderId: failed.orderId, reason: "payment_failed" } });

    const paid = await createOrder({ stock: 5 });
    await pay(paid.orderId, 5490, "pi_paid");
    await cancelUnpaidOrder(paid.orderId, "timeout");
    expect((await orderRow(paid.orderId)).status).toBe("paid");
    expect(await stockOf(paid.variant.variantId)).toBe(3);
  });
});

describe("Versand", () => {
  it("setzt processing bis alle Lieferantenbestellungen versendet sind, dann shipped; eine Mail je Sendung", async () => {
    const supplierA = await createSupplier();
    const supplierB = await createSupplier();
    const { orderId } = await createOrder({ supplierId: supplierA });
    await pay(orderId, 5490);
    const db = await getDb();
    const [poA, poB, poCancelled] = await db
      .insert(purchaseOrders)
      .values([
        { number: "PO-T-1", supplierId: supplierA, orderId, status: "shipped" },
        { number: "PO-T-2", supplierId: supplierB, orderId, status: "sent" },
        { number: "PO-T-3", supplierId: await createSupplier(), orderId, status: "cancelled" },
      ])
      .returning({ id: purchaseOrders.id });
    expect(poCancelled).toBeDefined();
    const first = (await db.insert(shipments).values({ orderId, purchaseOrderId: poA!.id, carrier: "BRT", trackingNumber: "T1" }).returning())[0]!;

    await onShipmentRecorded(orderId, first.id);
    await onShipmentRecorded(orderId, first.id);
    expect((await orderRow(orderId)).status).toBe("processing");
    expect((await orderRow(orderId)).shippedAt).toBeNull();
    expect(await emailJobs("order_shipped")).toHaveLength(1);

    // Zweite Sendung; die PO steht noch auf "sent", die erfasste Sendung zaehlt bereits.
    const second = (await db.insert(shipments).values({ orderId, purchaseOrderId: poB!.id, carrier: "DHL", trackingNumber: "T2" }).returning())[0]!;
    await onShipmentRecorded(orderId, second.id);
    const shipped = await orderRow(orderId);
    expect(shipped.status).toBe("shipped");
    expect(shipped.shippedAt).toBeInstanceOf(Date);
    const mails = await emailJobs("order_shipped");
    expect(mails.map((m) => (m.payload as EmailMessage).data.shipmentId).sort()).toEqual([first.id, second.id].sort());

    await markDelivered(orderId);
    await markDelivered(orderId);
    const delivered = await orderRow(orderId);
    expect(delivered.status).toBe("delivered");
    expect(delivered.deliveredAt).toBeInstanceOf(Date);

    const view = await getOrderById(orderId);
    expect(view?.shipments.map((s) => s.trackingNumber).sort()).toEqual(["T1", "T2"]);
  });

  it("setzt Bestellungen ohne Lieferantenbestellung sofort auf shipped und lehnt fremde Sendungen ab", async () => {
    const a = await createOrder();
    const b = await createOrder();
    await pay(a.orderId, 5490, "pi_a");
    const db = await getDb();
    const shipment = (await db.insert(shipments).values({ orderId: a.orderId }).returning())[0]!;
    await expectDomainError(onShipmentRecorded(b.orderId, shipment.id), "shipment_not_found");
    await onShipmentRecorded(a.orderId, shipment.id);
    expect((await orderRow(a.orderId)).status).toBe("shipped");

    const unpaidShipment = (await db.insert(shipments).values({ orderId: b.orderId }).returning())[0]!;
    await expectDomainError(onShipmentRecorded(b.orderId, unpaidShipment.id), "invalid_transition");
  });

  it("schliesst den Versand ab, wenn die letzte offene Lieferantenbestellung storniert wird (ohne weitere Mail)", async () => {
    const supplierA = await createSupplier();
    const supplierB = await createSupplier();
    const { orderId } = await createOrder({ supplierId: supplierA });
    await pay(orderId, 5490);
    const db = await getDb();
    const [poA, poB] = await db
      .insert(purchaseOrders)
      .values([
        { number: "PO-R-1", supplierId: supplierA, orderId, status: "shipped" },
        { number: "PO-R-2", supplierId: supplierB, orderId, status: "sent" },
      ])
      .returning({ id: purchaseOrders.id });
    const shipment = (await db.insert(shipments).values({ orderId, purchaseOrderId: poA!.id, carrier: "BRT", trackingNumber: "R1" }).returning())[0]!;
    await onShipmentRecorded(orderId, shipment.id);
    expect((await orderRow(orderId)).status).toBe("processing");

    // Solange PO B offen ist, aendert die Neubewertung nichts.
    await reevaluateShipmentState(orderId);
    expect((await orderRow(orderId)).status).toBe("processing");
    await expectDomainError(markDelivered(orderId), "invalid_transition");

    // Lieferant B kann nicht liefern: PO storniert (Lieferantenmodul), danach Neubewertung.
    await db.update(purchaseOrders).set({ status: "cancelled" }).where(eq(purchaseOrders.id, poB!.id));
    await reevaluateShipmentState(orderId);
    await reevaluateShipmentState(orderId);
    const shipped = await orderRow(orderId);
    expect(shipped.status).toBe("shipped");
    expect(shipped.shippedAt?.getTime()).toBe(shipment.shippedAt.getTime());
    expect(await emailJobs("order_shipped")).toHaveLength(1);
    await markDelivered(orderId);
    expect((await orderRow(orderId)).status).toBe("delivered");

    // Unbezahlte Bestellungen bleiben unberuehrt; unbekannte werden gemeldet.
    const unpaid = await createOrder();
    await reevaluateShipmentState(unpaid.orderId);
    expect((await orderRow(unpaid.orderId)).status).toBe("pending_payment");
    await expectDomainError(reevaluateShipmentState(crypto.randomUUID()), "order_not_found");
  });

  it("haelt bei teilerstatteter Bestellung nach Stornierung der letzten PO nur den Versandzeitpunkt fest", async () => {
    const supplierA = await createSupplier();
    const supplierB = await createSupplier();
    const { orderId } = await createOrder({ supplierId: supplierA });
    await pay(orderId, 5490);
    const db = await getDb();
    const [poA, poB] = await db
      .insert(purchaseOrders)
      .values([
        { number: "PO-R-3", supplierId: supplierA, orderId, status: "shipped" },
        { number: "PO-R-4", supplierId: supplierB, orderId, status: "sent" },
      ])
      .returning({ id: purchaseOrders.id });
    const shipment = (await db.insert(shipments).values({ orderId, purchaseOrderId: poA!.id }).returning())[0]!;
    await onShipmentRecorded(orderId, shipment.id);
    // Position von Lieferant B wird teilweise erstattet, die PO storniert.
    await onRefundSucceeded(await addRefund(orderId, 2000));
    expect(await orderRow(orderId)).toMatchObject({ status: "partially_refunded", shippedAt: null });
    await db.update(purchaseOrders).set({ status: "cancelled" }).where(eq(purchaseOrders.id, poB!.id));

    await reevaluateShipmentState(orderId);
    const after = await orderRow(orderId);
    expect(after.status).toBe("partially_refunded");
    expect(after.shippedAt?.getTime()).toBe(shipment.shippedAt.getTime());
    await markDelivered(orderId);
    expect((await orderRow(orderId))).toMatchObject({ status: "partially_refunded" });
    expect((await orderRow(orderId)).deliveredAt).toBeInstanceOf(Date);
  });
});

describe("Erstattungen", () => {
  it("summiert Teilerstattungen idempotent und gibt bei Vollerstattung vor Versand den Bestand frei", async () => {
    const supplierId = await createSupplier();
    const { orderId, variant } = await createOrder({ stock: 5, supplierId });
    await pay(orderId, 5490);
    const db = await getDb();
    await db.insert(purchaseOrders).values({ number: "PO-T-9", supplierId, orderId, status: "sent" });

    const partial = await addRefund(orderId, 1000);
    await onRefundSucceeded(partial);
    await onRefundSucceeded(partial);
    expect(await orderRow(orderId)).toMatchObject({ status: "partially_refunded", refundedCents: 1000 });
    expect(await stockOf(variant.variantId)).toBe(3);
    expect((await jobsOfType("invoice.credit_note")).map((j) => j.payload)).toEqual([{ refundId: partial }]);
    expect(await emailJobs("order_refunded")).toHaveLength(1);

    // Noch nicht als "succeeded" markierte Erstattung zaehlt ueber ihre ID; fehlgeschlagene nie.
    await addRefund(orderId, 700, "failed");
    const rest = await addRefund(orderId, 4490, "pending");
    await onRefundSucceeded(rest);
    await onRefundSucceeded(rest);
    expect(await orderRow(orderId)).toMatchObject({ status: "refunded", refundedCents: 5490 });
    expect(await stockOf(variant.variantId)).toBe(5);
    expect(await jobsOfType("invoice.credit_note")).toHaveLength(2);
    expect(await emailJobs("order_refunded")).toHaveLength(2);
    const alerts = await emailJobs("admin_alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.payload).toMatchObject({ data: { kind: "refunded_with_open_purchase_orders", purchaseOrders: ["PO-T-9"] } });

    await expectDomainError(onRefundSucceeded(crypto.randomUUID()), "refund_not_found");
  });

  it("gibt nach dem Versand keinen Bestand frei und lehnt fehlgeschlagene Erstattungen ab", async () => {
    const { orderId, variant } = await createOrder({ stock: 5 });
    await pay(orderId, 5490);
    const db = await getDb();
    const shipment = (await db.insert(shipments).values({ orderId }).returning())[0]!;
    await onShipmentRecorded(orderId, shipment.id);

    await expectDomainError(onRefundSucceeded(await addRefund(orderId, 100, "failed")), "refund_not_succeeded");
    await onRefundSucceeded(await addRefund(orderId, 5490));
    expect(await orderRow(orderId)).toMatchObject({ status: "refunded", refundedCents: 5490 });
    expect(await stockOf(variant.variantId)).toBe(3);
    await expectDomainError(adminCancelOrder(orderId), "invalid_transition");

    const unpaid = await createOrder();
    await expectDomainError(onRefundSucceeded(await addRefund(unpaid.orderId, 100)), "invalid_transition");
  });
});

describe("Kundenansicht", () => {
  it("gibt die Bestellung nur mit passendem Zugriffstoken heraus", async () => {
    const db = await getDb();
    const userId = (await db.insert(users).values({ email: "kunde@example.com" }).returning({ id: users.id }))[0]!.id;
    const { orderId, orderNumber, accessToken } = await createOrder({ userId });
    const other = await createOrder();

    const view = await getOrderByAccessToken(orderNumber, accessToken);
    expect(view).toMatchObject({ id: orderId, number: orderNumber, status: "pending_payment", totalCents: 5490, taxCents: 990 });
    expect(view?.items).toHaveLength(1);
    expect(view?.items[0]).toMatchObject({ quantity: 2, unitGrossCents: 2440, grossCents: 4880, vatRateBp: 2200 });
    expect(view).not.toHaveProperty("accessTokenHash");

    expect(await getOrderByAccessToken(orderNumber, other.accessToken)).toBeNull();
    expect(await getOrderByAccessToken(orderNumber, `${accessToken}x`)).toBeNull();
    expect(await getOrderByAccessToken(orderNumber, "")).toBeNull();
    expect(await getOrderByAccessToken("O-1999-000001", accessToken)).toBeNull();
    // Der gespeicherte Hash selbst ist kein gueltiges Token.
    expect(await getOrderByAccessToken(orderNumber, (await orderRow(orderId)).accessTokenHash)).toBeNull();

    expect((await listOrdersForUser(userId)).map((o) => o.id)).toEqual([orderId]);
    expect(await listOrdersForUser(crypto.randomUUID())).toEqual([]);
    expect(await getOrderById("keine-uuid")).toBeNull();
  });
});

describe("Verwaltung", () => {
  it("filtert, sucht und paginiert die Bestellliste", async () => {
    const first = await createOrder();
    const second = await createOrder();
    const third = await createOrder();
    await pay(second.orderId, 5490);
    const db = await getDb();
    await db.update(orders).set({ email: "100%_sonder@example.com" }).where(eq(orders.id, third.orderId));

    const all = await adminListOrders();
    expect(all.total).toBe(3);
    expect(all.items[0]).toMatchObject({ customerName: "Mario Rossi", shipToCountry: "IT", itemCount: 2, totalCents: 5490 });

    expect((await adminListOrders({ status: "paid" })).items.map((o) => o.id)).toEqual([second.orderId]);
    expect((await adminListOrders({ search: first.orderNumber.toLowerCase() })).items.map((o) => o.id)).toEqual([first.orderId]);
    expect((await adminListOrders({ search: "MARIO.ROSSI" })).total).toBe(2);
    // LIKE-Sonderzeichen werden woertlich gesucht
    expect((await adminListOrders({ search: "100%_s" })).items.map((o) => o.id)).toEqual([third.orderId]);
    expect((await adminListOrders({ search: "%" })).total).toBe(1);

    const page2 = await adminListOrders({ page: 2, pageSize: 2 });
    expect(page2).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page2.items).toHaveLength(1);
    expect((await adminListOrders({ from: new Date(Date.now() + 60_000) })).total).toBe(0);
    expect((await adminListOrders({ from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000) })).total).toBe(3);
    await expectDomainError(adminListOrders({ pageSize: 0 }), "validation_failed");
  });

  it("liefert die Detailansicht mit Zahlungen, Erstattungen, Lieferantenbestellungen und Marge", async () => {
    const supplierId = await createSupplier();
    const { orderId } = await createOrder({ supplierId });
    await pay(orderId, 5490);
    const db = await getDb();
    await db.update(payments).set({ feeCents: 190 }).where(eq(payments.orderId, orderId));
    await db.insert(purchaseOrders).values({ number: "PO-T-1", supplierId, orderId, status: "sent", costCents: 2000, shippingCostCents: 300 });
    await setInternalNote(orderId, "  Kunde ruft zurueck ");

    const detail = await adminGetOrder(orderId);
    expect(detail?.order).toMatchObject({ id: orderId, status: "paid", internalNote: "Kunde ruft zurueck" });
    expect(detail?.order).not.toHaveProperty("accessTokenHash");
    expect(detail?.items).toHaveLength(1);
    expect(detail?.payments).toHaveLength(1);
    expect(detail?.purchaseOrders[0]).toMatchObject({ number: "PO-T-1", supplierName: expect.stringMatching(/^Lieferant/) });
    expect(detail?.margin).toEqual({
      revenueNetCents: 4500,
      refundedNetCents: 0,
      costOfGoodsCents: 2000,
      supplierShippingCents: 300,
      paymentFeeCents: 190,
      marginCents: 2010,
      marginBp: 4467,
    });
    expect(detail?.allowedTransitions).toEqual(ORDER_TRANSITIONS.paid);

    await setInternalNote(orderId, "");
    expect((await orderRow(orderId)).internalNote).toBeNull();
    await expectDomainError(setInternalNote(crypto.randomUUID(), "x"), "order_not_found");
    expect(await adminGetOrder(crypto.randomUUID())).toBeNull();
  });

  it("storniert bezahlte Bestellungen nur nach vollstaendiger Erstattung", async () => {
    const unpaid = await createOrder({ stock: 5 });
    await adminCancelOrder(unpaid.orderId);
    expect((await orderRow(unpaid.orderId)).status).toBe("cancelled");
    expect(await stockOf(unpaid.variant.variantId)).toBe(5);
    expect(await emailJobs("order_cancelled")).toHaveLength(1);
    await adminCancelOrder(unpaid.orderId);

    const paid = await createOrder({ stock: 5 });
    await pay(paid.orderId, 5490);
    const error = await expectDomainError(adminCancelOrder(paid.orderId), "refund_required");
    expect(error.details).toMatchObject({ openCents: 5490 });
    await onRefundSucceeded(await addRefund(paid.orderId, 2000));
    await expectDomainError(adminCancelOrder(paid.orderId), "refund_required");
    await onRefundSucceeded(await addRefund(paid.orderId, 3490));
    await adminCancelOrder(paid.orderId);
    const cancelled = await orderRow(paid.orderId);
    expect(cancelled).toMatchObject({ status: "cancelled", refundedCents: 5490 });
    // Bestand wurde genau einmal freigegeben (bei der Vollerstattung).
    expect(await stockOf(paid.variant.variantId)).toBe(5);
    expect(await emailJobs("order_cancelled")).toHaveLength(1);
  });

  it("berechnet die Kennzahlen des Zeitraums", async () => {
    const a = await createOrder();
    const b = await createOrder();
    const c = await createOrder();
    await createOrder();
    await pay(a.orderId, 5490, "pi_a");
    await pay(b.orderId, 5490, "pi_b");
    await pay(c.orderId, 5490, "pi_c");
    const db = await getDb();
    const yesterday = new Date(Date.now() - 86_400_000);
    await db.update(orders).set({ paidAt: yesterday }).where(eq(orders.id, b.orderId));
    await db.update(orders).set({ paidAt: new Date(Date.now() - 40 * 86_400_000) }).where(eq(orders.id, c.orderId));
    await db.update(payments).set({ feeCents: 100 }).where(eq(payments.orderId, a.orderId));
    await onRefundSucceeded(await addRefund(b.orderId, 1098));
    const supplierId = await createSupplier();
    await db.insert(purchaseOrders).values([
      { number: "PO-T-1", supplierId, orderId: a.orderId, status: "pending" },
      { number: "PO-T-2", supplierId, orderId: b.orderId, status: "shipped" },
    ]);

    const stats = await getDashboardStats({ from: new Date(Date.now() - 7 * 86_400_000), to: new Date(Date.now() + 60_000) });
    expect(stats).toMatchObject({
      orderCount: 2,
      revenueGrossCents: 10980,
      revenueNetCents: 9000,
      averageOrderCents: 5490,
      refundedCents: 1098,
      refundRateBp: 1000,
      costOfGoodsCents: 4000,
      paymentFeeCents: 100,
      // 9000 - 900 (20 % von 4500 erstattet) - 4000 - 100
      marginCents: 4000,
      marginBp: 4444,
      openPurchaseOrders: 1,
    });
    expect(stats.series.length).toBeGreaterThanOrEqual(8);
    expect(stats.series.reduce((s, d) => s + d.orders, 0)).toBe(2);
    expect(stats.series.reduce((s, d) => s + d.revenueGrossCents, 0)).toBe(10980);
    expect(stats.series.at(-1)).toMatchObject({ orders: 1, revenueGrossCents: 5490 });
    expect(stats.series.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))).toBe(true);
    await expectDomainError(getDashboardStats({ from: new Date(), to: new Date(Date.now() - 1) }), "validation_failed");
  });
});
