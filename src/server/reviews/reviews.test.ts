import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { orderItems, orders, productReviews, productTranslations, products, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import {
  adminListReviews,
  countPendingReviews,
  getRatingSummaries,
  getReviewableItem,
  listPublishedReviews,
  listReviewableItems,
  moderateReview,
  submitReview,
} from "./index";

let counter = 0;
const address = { name: "Mario Rossi", line1: "Via Roma 1", postalCode: "20100", city: "Milano", province: "MI", country: "IT" };

async function seedUser(email = `kunde${++counter}@example.com`): Promise<string> {
  const db = await getDb();
  return (await db.insert(users).values({ email }).returning({ id: users.id }))[0]!.id;
}

async function seedProduct(name = "Lampada"): Promise<string> {
  const db = await getDb();
  counter += 1;
  const id = (await db.insert(products).values({ slug: `p-${counter}`, status: "active", complianceStatus: "ok" }).returning({ id: products.id }))[0]!.id;
  await db.insert(productTranslations).values({ productId: id, locale: "it", name });
  return id;
}

async function seedOrderItem(opts: {
  userId: string | null;
  productId: string;
  status?: "pending_payment" | "paid" | "shipped" | "delivered" | "cancelled" | "refunded" | "partially_refunded";
  delivered?: boolean;
}): Promise<{ orderId: string; orderItemId: string; number: string }> {
  const db = await getDb();
  counter += 1;
  const number = `O-2026-${String(counter).padStart(6, "0")}`;
  const delivered = opts.delivered ?? true;
  const orderId = (
    await db
      .insert(orders)
      .values({
        number,
        userId: opts.userId,
        email: "kunde@example.com",
        status: opts.status ?? (delivered ? "delivered" : "paid"),
        paidAt: new Date(),
        deliveredAt: delivered ? new Date(Date.UTC(2026, 10, counter % 28)) : null,
        billingAddress: address,
        shippingAddress: address,
        itemsNetCents: 1000,
        totalCents: 1000,
        taxCountry: "IT",
        taxRegime: "forfettario",
        taxTreatment: "forfettario_no_vat",
        accessTokenHash: `h-${counter}`,
        termsAcceptedAt: new Date(),
      })
      .returning({ id: orders.id })
  )[0]!.id;
  const orderItemId = (
    await db
      .insert(orderItems)
      .values({
        orderId,
        productId: opts.productId,
        sku: `S-${counter}`,
        name: "Lampada (Bestellung)",
        quantity: 1,
        unitNetCents: 1000,
        unitGrossCents: 1000,
        vatRateBp: 0,
        netCents: 1000,
        vatCents: 0,
        grossCents: 1000,
      })
      .returning({ id: orderItems.id })
  )[0]!.id;
  return { orderId, orderItemId, number };
}

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

beforeEach(async () => {
  await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

describe("Bewertbare Positionen", () => {
  it("listet nur eigene Positionen zugestellter, nicht stornierter/erstatteter Bestellungen ohne Bewertung", async () => {
    const user = await seedUser();
    const other = await seedUser();
    const product = await seedProduct();
    const delivered = await seedOrderItem({ userId: user, productId: product });
    const partial = await seedOrderItem({ userId: user, productId: product, status: "partially_refunded" });
    await seedOrderItem({ userId: user, productId: product, delivered: false });
    await seedOrderItem({ userId: user, productId: product, status: "refunded" });
    await seedOrderItem({ userId: user, productId: product, status: "cancelled" });
    await seedOrderItem({ userId: other, productId: product });

    const items = await listReviewableItems(user);
    expect(items.map((i) => i.orderItemId).sort()).toEqual([delivered.orderItemId, partial.orderItemId].sort());
    expect(items[0]).toMatchObject({ productId: product, productName: "Lampada (Bestellung)" });
    expect(items.every((i) => i.deliveredAt instanceof Date)).toBe(true);
    expect(await getReviewableItem(user, delivered.orderItemId)).toMatchObject({ productSlug: expect.stringMatching(/^p-/) });
    expect(await getReviewableItem(other, delivered.orderItemId)).toBeNull();
    expect(await listReviewableItems("kein-uuid")).toEqual([]);
  });
});

describe("Einreichen", () => {
  it("speichert eine Bewertung als pending und verhindert eine zweite fuer dieselbe Position", async () => {
    const user = await seedUser();
    const product = await seedProduct();
    const { orderItemId } = await seedOrderItem({ userId: user, productId: product });

    const result = await submitReview({ orderItemId, userId: user, rating: 5, title: "  Ottima\u0007 ", body: "Luce perfetta", authorName: "Mario   R.", locale: "it" });
    expect(result.status).toBe("pending");
    const db = await getDb();
    const row = (await db.select().from(productReviews).where(eq(productReviews.id, result.reviewId)))[0]!;
    expect(row).toMatchObject({ status: "pending", rating: 5, title: "Ottima", authorName: "Mario R.", productId: product, userId: user });

    await expectDomainError(submitReview({ orderItemId, userId: user, rating: 4, locale: "it" }), "review_exists");
    expect(await listReviewableItems(user)).toEqual([]);
    // Unveroeffentlicht: keine Anzeige, kein Durchschnitt.
    expect((await getRatingSummaries([product]))[product]).toEqual({ average: null, count: 0 });
  });

  it("lehnt fremde, nicht zugestellte und ungueltige Bewertungen ab", async () => {
    const user = await seedUser();
    const stranger = await seedUser();
    const product = await seedProduct();
    const own = await seedOrderItem({ userId: user, productId: product });
    const notDelivered = await seedOrderItem({ userId: user, productId: product, delivered: false });
    const guestOrder = await seedOrderItem({ userId: null, productId: product });

    await expectDomainError(submitReview({ orderItemId: own.orderItemId, userId: stranger, rating: 5, locale: "it" }), "review_not_allowed");
    await expectDomainError(submitReview({ orderItemId: notDelivered.orderItemId, userId: user, rating: 5, locale: "it" }), "review_not_allowed");
    await expectDomainError(submitReview({ orderItemId: guestOrder.orderItemId, userId: user, rating: 5, locale: "it" }), "review_not_allowed");
    await expectDomainError(submitReview({ orderItemId: own.orderItemId, userId: user, rating: 6, locale: "it" }), "validation_failed");
    await expectDomainError(submitReview({ orderItemId: own.orderItemId, userId: user, rating: 3, body: "x".repeat(4001), locale: "it" }), "validation_failed");
    await expectDomainError(submitReview({ orderItemId: own.orderItemId, userId: user, rating: 3, locale: "xx" as "it" }), "validation_failed");
  });
});

describe("Moderation und Anzeige", () => {
  it("zeigt nur veroeffentlichte Bewertungen mit Durchschnitt, Sprache des Besuchers zuerst", async () => {
    const product = await seedProduct();
    const reviewer = async (rating: number, locale: "it" | "de") => {
      const user = await seedUser();
      const { orderItemId } = await seedOrderItem({ userId: user, productId: product });
      return (await submitReview({ orderItemId, userId: user, rating, locale, body: `Testo ${rating}` })).reviewId;
    };
    const r5 = await reviewer(5, "it");
    const r4 = await reviewer(4, "de");
    const r1 = await reviewer(1, "it");
    const actor = await seedUser("staff@example.com");

    expect(await countPendingReviews()).toBe(3);
    await moderateReview(r5, "published", actor, "ok");
    await moderateReview(r4, "published", actor);
    await moderateReview(r1, "rejected", actor, "Inhalt nicht zum Produkt");
    expect(await countPendingReviews()).toBe(0);

    const list = await listPublishedReviews(product, { locale: "de" });
    expect(list.summary).toEqual({ average: 4.5, count: 2 });
    expect(list.total).toBe(2);
    expect(list.items.map((r) => r.id)).toEqual([r4, r5]);
    expect(list.items.every((r) => r.verifiedPurchase === true)).toBe(true);

    const summaries = await getRatingSummaries([product, "x"]);
    expect(summaries).toEqual({ [product]: { average: 4.5, count: 2 } });

    const rejected = await adminListReviews({ status: "rejected" });
    expect(rejected.items.map((r) => [r.id, r.moderationNote, r.productName])).toEqual([[r1, "Inhalt nicht zum Produkt", "Lampada"]]);
    expect((await adminListReviews()).total).toBe(3);

    await expectDomainError(moderateReview("00000000-0000-4000-8000-000000000000", "published", actor), "review_not_found");
    await expectDomainError(moderateReview(r1, "pending" as "published", actor), "validation_failed");
  });

  it("liefert ohne veroeffentlichte Bewertungen eine leere Liste ohne Durchschnitt", async () => {
    const product = await seedProduct();
    expect(await listPublishedReviews(product)).toMatchObject({ items: [], total: 0, summary: { average: null, count: 0 } });
    expect(await listPublishedReviews("kein-uuid")).toMatchObject({ items: [], total: 0 });
  });
});
