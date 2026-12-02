import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("@/server/auth", async () => (await import("@/server/orders/test-support")).authMock());
vi.mock("@/server/catalog", async () => (await import("@/server/orders/test-support")).catalogMock());
vi.mock("@/server/jobs", async () => (await import("@/server/orders/test-support")).jobsMock());
vi.mock("@/server/tax", async () => (await import("@/server/orders/test-support")).taxMock());

import { getDb } from "@/db";
import { orders, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { checkoutInput, createShippingRateRow, createVariant } from "@/server/orders/test-support";
import { updateSettings } from "@/server/settings";
import { addToCart, placeOrder } from "./index";

beforeEach(async () => {
  await createTestDb();
});
afterAll(async () => {
  await closeDb();
});

describe("Kasse und Not-Aus Verkaeufe (Control Center)", () => {
  it("lehnt neue Bestellungen mit sales_paused ab, ohne etwas zu veraendern; danach wieder moeglich", async () => {
    const variant = await createVariant({ priceCents: 2440, stock: 5 });
    const { cartToken } = await addToCart(null, variant.variantId, 1, "it");
    const rateId = await createShippingRateRow({ countries: ["IT"], priceCents: 610 });
    const first = await placeOrder(checkoutInput(cartToken, rateId));
    const db = await getDb();
    const stockAfterFirst = (await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, variant.variantId)))[0]!.stock;

    await updateSettings({ control: { killSwitches: { sales: true } } });
    await expect(placeOrder(checkoutInput(cartToken, rateId))).rejects.toMatchObject({ code: "sales_paused" });
    // Die aeltere unbezahlte Bestellung desselben Warenkorbs bleibt unberuehrt (keine Stornierung, kein Bestandswechsel).
    expect((await db.select({ status: orders.status }).from(orders).where(eq(orders.id, first.orderId)))[0]!.status).toBe("pending_payment");
    expect((await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, variant.variantId)))[0]!.stock).toBe(stockAfterFirst);
    expect(await db.select().from(orders)).toHaveLength(1);

    await updateSettings({ control: { killSwitches: { sales: false } } });
    const again = await placeOrder(checkoutInput(cartToken, rateId));
    expect(again.orderId).not.toBe(first.orderId);
  });
});
