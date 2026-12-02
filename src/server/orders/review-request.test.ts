import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("@/server/auth", async () => (await import("./test-support")).authMock());
vi.mock("@/server/catalog", async () => (await import("./test-support")).catalogMock());
vi.mock("@/server/jobs", async () => (await import("./test-support")).jobsMock());
vi.mock("@/server/tax", async () => (await import("./test-support")).taxMock());

import { getDb } from "@/db";
import { orderItems, orders, products, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { addToCart, placeOrder } from "@/server/checkout";
import type { EmailMessage } from "@/server/contracts";
import { updateSettings } from "@/server/settings";
import { checkoutInput, createShippingRateRow, createVariant, jobsOfType } from "./test-support";
import { markDelivered, markOrderPaid } from "./index";

async function shippedOrder(userId: string | null) {
  const variant = await createVariant({ priceCents: 2440, stock: 10, costCents: 1000 });
  const { cartToken } = await addToCart(null, variant.variantId, 1, "de");
  const rateId = await createShippingRateRow({ countries: ["IT"], priceCents: 610 });
  const placed = await placeOrder(checkoutInput(cartToken, rateId, { userId, locale: "de" }));
  const db = await getDb();
  const [row] = await db.select({ totalCents: orders.totalCents }).from(orders).where(eq(orders.id, placed.orderId));
  await markOrderPaid({ orderId: placed.orderId, stripePaymentIntentId: `pi_${placed.orderId}`, stripeChargeId: "ch_1", amountCents: row!.totalCents, method: "card", livemode: false });
  // Versandstand direkt setzen: Gegenstand dieses Tests ist nur der Schritt shipped -> delivered.
  await db.update(orders).set({ status: "shipped", shippedAt: new Date() }).where(eq(orders.id, placed.orderId));
  return { ...placed, variant };
}

async function reviewJobs() {
  return (await jobsOfType("email.send")).filter((j) => (j.payload as EmailMessage).template === "review_request");
}

beforeEach(async () => {
  await createTestDb();
  await updateSettings({ shop: { supportEmail: "betrieb@example.com" } });
});
afterAll(async () => {
  await closeDb();
});

describe("markDelivered -> review_request", () => {
  it("reiht fuer Bestellungen mit Kundenkonto genau eine Bewertungsanfrage ein", async () => {
    const db = await getDb();
    const userId = (await db.insert(users).values({ email: "kunde@example.com" }).returning({ id: users.id }))[0]!.id;
    const { orderId } = await shippedOrder(userId);

    await markDelivered(orderId);
    await markDelivered(orderId);

    const jobs = await reviewJobs();
    expect(jobs).toHaveLength(1);
    const payload = jobs[0]!.payload as EmailMessage;
    expect(payload).toMatchObject({ template: "review_request", locale: "de", data: { orderId }, entity: "order", entityId: orderId });
    expect(jobs[0]!.dedupeKey).toBe(`email:review_request:${orderId}`);
  });

  it("keine Anfrage fuer Gastbestellungen (Bewertungen setzen ein Kundenkonto voraus)", async () => {
    const { orderId } = await shippedOrder(null);
    await markDelivered(orderId);
    expect((await getDb().then((db) => db.select().from(orders).where(eq(orders.id, orderId))))[0]!.status).toBe("delivered");
    expect(await reviewJobs()).toHaveLength(0);
  });

  it("keine Anfrage, wenn kein Produkt der Bestellung mehr existiert", async () => {
    const db = await getDb();
    const userId = (await db.insert(users).values({ email: "kunde2@example.com" }).returning({ id: users.id }))[0]!.id;
    const { orderId } = await shippedOrder(userId);
    // Position verweist auf ein inzwischen geloeschtes Produkt (order_items.product_id hat keinen Fremdschluessel).
    await db.update(orderItems).set({ productId: crypto.randomUUID() }).where(eq(orderItems.orderId, orderId));
    expect(await db.select().from(products).where(eq(products.id, (await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)))[0]!.productId!))).toHaveLength(0);
    await markDelivered(orderId);
    expect(await reviewJobs()).toHaveLength(0);
  });
});
