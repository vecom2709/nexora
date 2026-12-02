import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("@/server/auth", async () => (await import("../orders/test-support")).authMock());
vi.mock("@/server/catalog", async () => (await import("../orders/test-support")).catalogMock());
vi.mock("@/server/jobs", async () => (await import("../orders/test-support")).jobsMock());
vi.mock("@/server/tax", async () => (await import("../orders/test-support")).taxMock());

import { getDb } from "@/db";
import { products, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { checkoutInput, createShippingRateRow, createVariant, stockOf } from "../orders/test-support";
import { addToCart, getCart, placeOrder, resolveCustomerLocale } from "./index";
import { isPurchasableProduct } from "./visibility";

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

async function setProduct(productId: string, values: Partial<typeof products.$inferInsert>): Promise<void> {
  const db = await getDb();
  await db.update(products).set(values).where(eq(products.id, productId));
}

beforeEach(async () => {
  await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

describe("Kaufbarkeit (Compliance und Freigabe)", () => {
  it("nimmt nur compliance-gepruefte Produkte ohne offene/abgelehnte Freigabe in den Warenkorb", async () => {
    const missing = await createVariant({ priceCents: 1000 });
    // Ohne GPSR-Pruefung (Standard nach dem Anlegen: complianceStatus "missing") -> nicht kaufbar.
    // createVariant setzt fuer die uebrigen Tests "ok"; hier wird der Ausgangszustand hergestellt.
    await setProduct(missing.productId, { complianceStatus: "missing" });
    await expectDomainError(addToCart(null, missing.variantId, 1, "it"), "variant_unavailable");

    const pending = await createVariant({ priceCents: 1000 });
    await setProduct(pending.productId, { complianceStatus: "ok", approvalState: "pending" });
    await expectDomainError(addToCart(null, pending.variantId, 1, "it"), "variant_unavailable");

    const ok = await createVariant({ priceCents: 1000 });
    await setProduct(ok.productId, { complianceStatus: "ok", approvalState: "approved" });
    const { cart } = await addToCart(null, ok.variantId, 1, "it");
    expect(cart.lines[0]?.available).toBe(true);
  });

  it("sperrt eine Position, deren Produkt nachtraeglich gesperrt wird, und verhindert die Bestellung", async () => {
    const rate = await createShippingRateRow({ countries: ["IT"], priceCents: 500 });
    const v = await createVariant({ priceCents: 2000, stock: 5 });
    await setProduct(v.productId, { complianceStatus: "ok" });
    const { cartToken } = await addToCart(null, v.variantId, 2, "it");

    await setProduct(v.productId, { complianceStatus: "blocked" });
    const cart = await getCart(cartToken, "it");
    expect(cart?.lines[0]).toMatchObject({ available: false, maxQuantity: 0 });
    expect(cart?.subtotalCents).toBe(0);
    await expectDomainError(placeOrder(checkoutInput(cartToken, rate)), "cart_item_unavailable");
    expect(await stockOf(v.variantId)).toBe(5);

    await setProduct(v.productId, { complianceStatus: "ok", approvalState: "rejected" });
    await expectDomainError(placeOrder(checkoutInput(cartToken, rate)), "cart_item_unavailable");
  });

  it("entscheidet wie die Regel: aktiv + Compliance ok + keine offene/abgelehnte Freigabe", () => {
    expect(isPurchasableProduct({ status: "active", complianceStatus: "ok", approvalState: "none" })).toBe(true);
    expect(isPurchasableProduct({ status: "active", complianceStatus: "ok", approvalState: "approved" })).toBe(true);
    expect(isPurchasableProduct({ status: "active", complianceStatus: "missing", approvalState: "none" })).toBe(false);
    expect(isPurchasableProduct({ status: "draft", complianceStatus: "ok", approvalState: "none" })).toBe(false);
  });
});

describe("Sprache der Bestellung", () => {
  it("uebernimmt die im Kundenportal gewaehlte Sprache, sonst die Sprache der Kasse", async () => {
    const db = await getDb();
    const withPreference = (await db.insert(users).values({ email: "a@example.com", preferredLocale: "de" }).returning({ id: users.id }))[0]!.id;
    const without = (await db.insert(users).values({ email: "b@example.com" }).returning({ id: users.id }))[0]!.id;
    const invalid = (await db.insert(users).values({ email: "c@example.com", preferredLocale: "xx" }).returning({ id: users.id }))[0]!.id;
    expect(await resolveCustomerLocale(withPreference, "it")).toBe("de");
    expect(await resolveCustomerLocale(without, "fr")).toBe("fr");
    expect(await resolveCustomerLocale(invalid, "es")).toBe("es");
    expect(await resolveCustomerLocale(null, "en")).toBe("en");
    expect(await resolveCustomerLocale("kein-uuid", "it")).toBe("it");
  });
});
