import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { productTranslations, products, users, variants, wishlistItems, wishlists } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";

vi.mock("@/server/tax", () => ({ getVatRate: vi.fn(async () => 2200) }));

import { hashToken } from "@/server/auth";
import {
  addToWishlist,
  countWishlistItems,
  getWishlist,
  getWishlistProductIds,
  MAX_WISHLIST_ITEMS,
  mergeGuestWishlist,
  removeFromWishlist,
} from "./index";

let counter = 0;

async function seedProduct(opts: { complianceStatus?: "ok" | "missing" } = {}): Promise<{ id: string; variantId: string }> {
  const db = await getDb();
  counter += 1;
  const id = (
    await db
      .insert(products)
      .values({ slug: `w-${counter}`, status: "active", complianceStatus: opts.complianceStatus ?? "ok" })
      .returning({ id: products.id })
  )[0]!.id;
  await db.insert(productTranslations).values({ productId: id, locale: "it", name: `Articolo ${counter}` });
  const variantId = (await db.insert(variants).values({ productId: id, sku: `W-${counter}`, priceCents: 1000, stock: 3 }).returning({ id: variants.id }))[0]!.id;
  return { id, variantId };
}

async function seedUser(): Promise<string> {
  const db = await getDb();
  counter += 1;
  return (await db.insert(users).values({ email: `w${counter}@example.com` }).returning({ id: users.id }))[0]!.id;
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

describe("Wunschliste", () => {
  it("legt fuer Gaeste eine Liste mit gehashtem Token an und verwendet sie weiter", async () => {
    const a = await seedProduct();
    const b = await seedProduct();
    const first = await addToWishlist(null, a.id, { locale: "it", variantId: a.variantId });
    expect(first.token).toEqual(expect.any(String));
    const token = first.token!;
    const db = await getDb();
    const stored = await db.select().from(wishlists);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).toBe(hashToken(token));
    expect(stored[0]?.tokenHash).not.toBe(token);

    const second = await addToWishlist({ token }, b.id, { locale: "it", variantId: a.variantId });
    expect(second.token).toBeNull();
    expect(second.wishlist.items.map((i) => i.id).sort()).toEqual([a.id, b.id].sort());
    // Fremde Variante wird nicht uebernommen.
    expect(second.wishlist.items.find((i) => i.id === b.id)?.variantId).toBeNull();
    expect(second.wishlist.items.find((i) => i.id === a.id)?.variantId).toBe(a.variantId);

    // Doppeltes Merken bleibt ein Eintrag.
    await addToWishlist({ token }, a.id, { locale: "it" });
    expect((await getWishlist({ token }, "it"))?.items).toHaveLength(2);
    expect(await getWishlistProductIds({ token })).toEqual(new Set([a.id, b.id]));

    const after = await removeFromWishlist({ token }, a.id, "it");
    expect(after.items.map((i) => i.id)).toEqual([b.id]);
    expect(await getWishlist({ token: "x".repeat(40) }, "it")).toBeNull();
    expect(await getWishlist(null, "it")).toBeNull();
  });

  it("fuehrt Kundenlisten ueber die user_id und blendet unsichtbare Produkte aus", async () => {
    const user = await seedUser();
    const visible = await seedProduct();
    const later = await seedProduct();
    const res = await addToWishlist({ userId: user }, visible.id, { locale: "it" });
    expect(res.token).toBeNull();
    await addToWishlist({ userId: user }, later.id, { locale: "it" });
    const db = await getDb();
    await db.update(products).set({ complianceStatus: "blocked" }).where(eq(products.id, later.id));

    const list = await getWishlist({ userId: user }, "it");
    expect(list?.items.map((i) => i.id)).toEqual([visible.id]);
    expect(await countWishlistItems({ userId: user })).toBe(1);
    // Gespeichert bleibt der Eintrag trotzdem.
    expect(await db.select().from(wishlistItems)).toHaveLength(2);

    const hidden = await seedProduct({ complianceStatus: "missing" });
    await expectDomainError(addToWishlist({ userId: user }, hidden.id, { locale: "it" }), "product_not_found");
    await expectDomainError(addToWishlist({ userId: user }, "kein-uuid", { locale: "it" }), "product_not_found");
    await expectDomainError(removeFromWishlist({ token: "y".repeat(40) }, visible.id, "it"), "wishlist_not_found");
  });

  it("begrenzt die Zahl der Eintraege", async () => {
    const user = await seedUser();
    const db = await getDb();
    const list = (await db.insert(wishlists).values({ userId: user }).returning({ id: wishlists.id }))[0]!.id;
    for (let i = 0; i < MAX_WISHLIST_ITEMS; i++) {
      const p = await seedProduct();
      await db.insert(wishlistItems).values({ wishlistId: list, productId: p.id });
    }
    const extra = await seedProduct();
    await expectDomainError(addToWishlist({ userId: user }, extra.id, { locale: "it" }), "wishlist_limit_reached");
  }, 60_000);

  it("uebernimmt die Gastliste nach der Anmeldung idempotent", async () => {
    const user = await seedUser();
    const a = await seedProduct();
    const b = await seedProduct();
    await addToWishlist({ userId: user }, a.id, { locale: "it" });
    const guest = await addToWishlist(null, a.id, { locale: "it" });
    await addToWishlist({ token: guest.token! }, b.id, { locale: "it" });

    await mergeGuestWishlist(guest.token!, user);
    await mergeGuestWishlist(guest.token!, user);
    const list = await getWishlist({ userId: user }, "it");
    expect(list?.items.map((i) => i.id).sort()).toEqual([a.id, b.id].sort());
    const db = await getDb();
    expect(await db.select().from(wishlists)).toHaveLength(1);
    expect(await getWishlist({ token: guest.token! }, "it")).toBeNull();
  });
});
