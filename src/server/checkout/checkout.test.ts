import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";

vi.mock("@/server/auth", async () => (await import("../orders/test-support")).authMock());
vi.mock("@/server/catalog", async () => (await import("../orders/test-support")).catalogMock());
vi.mock("@/server/jobs", async () => (await import("../orders/test-support")).jobsMock());
vi.mock("@/server/tax", async () => (await import("../orders/test-support")).taxMock());

import { getDb } from "@/db";
import { carts, discountCodes, orderItems, orders, products, variants } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError, type TaxCalculationInput } from "@/server/contracts";
import { updateSettings } from "@/server/settings";
import * as taxModule from "@/server/tax";
import { checkoutInput, createShippingRateRow, createSupplier, createVariant, jobsOfType, stockOf } from "../orders/test-support";
import {
  addToCart,
  allocateDiscount,
  applyDiscountCode,
  computeDiscountCents,
  createDiscountCode,
  createShippingRate,
  deleteShippingRate,
  getCart,
  listDiscountCodes,
  listShippingOptions,
  listShippingRates,
  placeOrder,
  quoteCheckout,
  removeCartItem,
  updateCartItem,
  updateDiscountCode,
  updateShippingRate,
} from "./index";

const taxState = (taxModule as unknown as { __state: { viesResult: { valid: boolean | null }; calls: TaxCalculationInput[] } }).__state;

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

beforeEach(async () => {
  await createTestDb();
  // Diese Tests pruefen Katalog-/Kassenlogik unabhaengig von GPSR: neue Produkte gelten hier als compliance-geprueft.
  // Die Sichtbarkeitsregel (compliance_status/approval_state) selbst testen shop-features.test.ts bzw. shop-rules.test.ts.
  await (await getDb()).execute(sql`alter table products alter column compliance_status set default 'ok'`);
  taxState.viesResult = { valid: null };
  taxState.calls.length = 0;
});
afterAll(async () => {
  await closeDb();
});

describe("Rabattverteilung", () => {
  it("verteilt proportional und gibt die Restcent der groessten Position", () => {
    const lines = [
      { key: "a", amountCents: 999 },
      { key: "b", amountCents: 1999 },
      { key: "c", amountCents: 3333 },
    ];
    const discount = computeDiscountCents("percent", 1000, 6331);
    expect(discount).toBe(633);
    const shares = allocateDiscount(lines, discount);
    expect(shares.get("a")).toBe(99);
    expect(shares.get("b")).toBe(199);
    expect(shares.get("c")).toBe(335);
    expect([...shares.values()].reduce((s, v) => s + v, 0)).toBe(633);
  });

  it("uebersteigt nie den Betrag einer Position und nie die Zwischensumme", () => {
    const tiny = allocateDiscount(
      [
        { key: "a", amountCents: 1 },
        { key: "b", amountCents: 1 },
        { key: "c", amountCents: 1 },
      ],
      2,
    );
    expect([...tiny.values()].sort()).toEqual([0, 1, 1]);
    const capped = allocateDiscount([{ key: "a", amountCents: 500 }], 9999);
    expect(capped.get("a")).toBe(500);
    expect(computeDiscountCents("fixed", 5000, 1200)).toBe(1200);
    expect(computeDiscountCents("percent", 2500, 1999)).toBe(500);
  });

  it("ist fuer viele Betraege auf den Cent genau", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const lines = Array.from({ length: (seed % 5) + 1 }, (_, i) => ({ key: `k${i}`, amountCents: ((seed * 7919 + i * 104729) % 9999) + 1 }));
      const subtotal = lines.reduce((s, l) => s + l.amountCents, 0);
      const discount = computeDiscountCents("percent", (seed * 37) % 10001, subtotal);
      const shares = allocateDiscount(lines, discount);
      expect([...shares.values()].reduce((s, v) => s + v, 0)).toBe(discount);
      for (const l of lines) {
        expect(shares.get(l.key)).toBeGreaterThanOrEqual(0);
        expect(shares.get(l.key)).toBeLessThanOrEqual(l.amountCents);
      }
    }
  });
});

describe("Warenkorb", () => {
  it("legt einen Warenkorb an und speichert nur den Token-Hash", async () => {
    const v = await createVariant({ priceCents: 1500, stock: 5 });
    const { cartToken, cart } = await addToCart(null, v.variantId, 2, "de");
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]).toMatchObject({ quantity: 2, unitPriceCents: 1500, lineTotalCents: 3000, available: true, maxQuantity: 5 });
    expect(cart.lines[0]?.name).toMatch(/^Produkt /);
    expect(cart.subtotalCents).toBe(3000);
    expect(cart.itemCount).toBe(2);

    const db = await getDb();
    const stored = await db.select().from(carts);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).not.toBe(cartToken);
    expect(stored[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const again = await addToCart(cartToken, v.variantId, 1, "it");
    expect(again.cartToken).toBe(cartToken);
    expect(again.cart.lines[0]?.quantity).toBe(3);
    expect(again.cart.lines[0]?.name).toMatch(/^Prodotto /);
    expect(await getCart("unbekanntes-token-1234567890", "it")).toBeNull();
    expect(await getCart(null, "it")).toBeNull();
  });

  it("begrenzt Mengen durch Bestand und die Obergrenze 99", async () => {
    const limited = await createVariant({ priceCents: 1000, stock: 3 });
    const backorder = await createVariant({ priceCents: 1000, stock: 0, allowBackorder: true });
    const soldOut = await createVariant({ priceCents: 1000, stock: 0 });

    const { cartToken } = await addToCart(null, limited.variantId, 3, "it");
    const tooMany = await expectDomainError(addToCart(cartToken, limited.variantId, 1, "it"), "quantity_exceeds_stock");
    expect(tooMany.details).toMatchObject({ maxQuantity: 3 });
    await expectDomainError(addToCart(cartToken, soldOut.variantId, 1, "it"), "out_of_stock");
    await expectDomainError(addToCart(cartToken, limited.variantId, 0, "it"), "validation_failed");
    await expectDomainError(addToCart(cartToken, limited.variantId, 100, "it"), "validation_failed");

    const withBackorder = await addToCart(cartToken, backorder.variantId, 99, "it");
    expect(withBackorder.cart.lines.find((l) => l.variantId === backorder.variantId)).toMatchObject({ available: true, maxQuantity: null });
    await expectDomainError(addToCart(cartToken, backorder.variantId, 1, "it"), "quantity_limit");

    const updated = await updateCartItem(cartToken, limited.variantId, 1, "it");
    expect(updated.lines.find((l) => l.variantId === limited.variantId)?.quantity).toBe(1);
    await expectDomainError(updateCartItem(cartToken, limited.variantId, 4, "it"), "quantity_exceeds_stock");
    const removed = await updateCartItem(cartToken, limited.variantId, 0, "it");
    expect(removed.lines.map((l) => l.variantId)).toEqual([backorder.variantId]);
    expect((await removeCartItem(cartToken, backorder.variantId, "it")).lines).toHaveLength(0);
  });

  it("zeigt nicht mehr verfuegbare Positionen mit available=false und ohne Anteil an der Summe", async () => {
    const a = await createVariant({ priceCents: 1000, stock: 5 });
    const b = await createVariant({ priceCents: 2000, stock: 5 });
    const { cartToken } = await addToCart(null, a.variantId, 2, "it");
    await addToCart(cartToken, b.variantId, 1, "it");
    const db = await getDb();
    await db.update(variants).set({ stock: 1 }).where(eq(variants.id, a.variantId));

    const cart = await getCart(cartToken, "it");
    expect(cart?.lines.find((l) => l.variantId === a.variantId)).toMatchObject({ available: false, maxQuantity: 1, quantity: 2 });
    expect(cart?.subtotalCents).toBe(2000);
    expect(cart?.itemCount).toBe(3);

    await db.update(products).set({ status: "archived" }).where(eq(products.id, b.productId));
    const archived = await getCart(cartToken, "it");
    expect(archived?.lines.find((l) => l.variantId === b.variantId)).toMatchObject({ available: false, maxQuantity: 0 });
    expect(archived?.subtotalCents).toBe(0);
  });
});

describe("Rabattcodes", () => {
  it("prueft Aktivitaet, Zeitraum, Kontingent und Mindestbestellwert", async () => {
    const v = await createVariant({ priceCents: 5000, stock: 10 });
    const { cartToken } = await addToCart(null, v.variantId, 1, "it");
    const past = new Date(Date.now() - 86_400_000);
    const future = new Date(Date.now() + 86_400_000);
    await createDiscountCode({ code: "aktiv10", type: "percent", value: 1000 });
    await createDiscountCode({ code: "INAKTIV", type: "percent", value: 1000, active: false });
    await createDiscountCode({ code: "ABGELAUFEN", type: "percent", value: 1000, endsAt: past });
    await createDiscountCode({ code: "ZUKUNFT", type: "percent", value: 1000, startsAt: future });
    await createDiscountCode({ code: "MINDEST", type: "fixed", value: 500, minOrderCents: 6000 });
    const used = await createDiscountCode({ code: "VERBRAUCHT", type: "fixed", value: 500, maxUses: 1 });
    const db = await getDb();
    await db.update(discountCodes).set({ usedCount: 1 }).where(eq(discountCodes.id, used.id));

    await expectDomainError(applyDiscountCode(cartToken, "GIBTSNICHT", "it"), "discount_not_found");
    await expectDomainError(applyDiscountCode(cartToken, "inaktiv", "it"), "discount_inactive");
    await expectDomainError(applyDiscountCode(cartToken, "ABGELAUFEN", "it"), "discount_expired");
    await expectDomainError(applyDiscountCode(cartToken, "ZUKUNFT", "it"), "discount_not_started");
    await expectDomainError(applyDiscountCode(cartToken, "MINDEST", "it"), "discount_min_order");
    await expectDomainError(applyDiscountCode(cartToken, "VERBRAUCHT", "it"), "discount_exhausted");

    const applied = await applyDiscountCode(cartToken, " Aktiv10 ", "it");
    expect(applied).toMatchObject({ discountCode: "AKTIV10", discountCents: 500, subtotalCents: 5000 });
    expect((await applyDiscountCode(cartToken, null, "it")).discountCents).toBe(0);

    await expectDomainError(createDiscountCode({ code: "AKTIV10", type: "fixed", value: 100 }), "discount_code_exists");
    await expectDomainError(createDiscountCode({ code: "ZUVIEL", type: "percent", value: 10001 }), "validation_failed");
    const patched = await updateDiscountCode(used.id, { maxUses: 5 });
    expect(patched.maxUses).toBe(5);
    expect(await listDiscountCodes()).toHaveLength(6);
  });

  it("wendet einen Code nicht mehr an, wenn der Mindestbestellwert unterschritten wird", async () => {
    const v = await createVariant({ priceCents: 3000, stock: 10 });
    const { cartToken } = await addToCart(null, v.variantId, 2, "it");
    await createDiscountCode({ code: "AB50", type: "fixed", value: 700, minOrderCents: 5000 });
    expect((await applyDiscountCode(cartToken, "AB50", "it")).discountCents).toBe(700);
    const smaller = await updateCartItem(cartToken, v.variantId, 1, "it");
    expect(smaller).toMatchObject({ discountCode: null, discountCents: 0 });
  });
});

describe("Versandarten", () => {
  it("waehlt nach Land und Gewicht und rechnet die Freigrenze gegen die Zwischensumme nach Rabatt", async () => {
    const v = await createVariant({ priceCents: 5000, stock: 10, weightGrams: 1500 });
    const { cartToken } = await addToCart(null, v.variantId, 2, "it");
    const light = await createShippingRate({ name: "Leicht", countries: ["it"], priceCents: 490, maxWeightGrams: 2000 });
    const heavy = await createShippingRate({ name: "Paket", countries: ["IT", "DE"], priceCents: 890, minWeightGrams: 2001, freeAboveCents: 9500 });
    await createShippingRate({ name: "Frankreich", countries: ["FR"], priceCents: 1290 });
    await createShippingRate({ name: "Aus", countries: ["IT"], priceCents: 100, active: false });
    expect(light.countries).toEqual(["IT"]);

    // 3000 g, Zwischensumme 10000 >= 9500 -> versandkostenfrei
    expect(await listShippingOptions(cartToken, "it")).toEqual([
      { rateId: heavy.id, name: "Paket", priceCents: 0, deliveryDaysMin: 3, deliveryDaysMax: 7 },
    ]);
    // Rabatt 10 % -> 9000 < 9500 -> Versand kostet wieder
    await createDiscountCode({ code: "ZEHN", type: "percent", value: 1000 });
    await applyDiscountCode(cartToken, "ZEHN", "it");
    expect((await listShippingOptions(cartToken, "IT"))[0]?.priceCents).toBe(890);
    expect((await listShippingOptions(cartToken, "DE")).map((o) => o.rateId)).toEqual([heavy.id]);
    expect(await listShippingOptions(cartToken, "ES")).toEqual([]);

    await updateCartItem(cartToken, v.variantId, 1, "it");
    expect((await listShippingOptions(cartToken, "IT")).map((o) => o.rateId)).toEqual([light.id]);

    await expectDomainError(updateShippingRate(light.id, { maxWeightGrams: 10, minWeightGrams: 20 }), "validation_failed");
    expect((await updateShippingRate(light.id, { priceCents: 550 })).priceCents).toBe(550);
    await deleteShippingRate(light.id);
    expect(await listShippingRates()).toHaveLength(3);
    await expectDomainError(deleteShippingRate(light.id), "shipping_rate_not_found");
  });
});

describe("quoteCheckout", () => {
  it("uebergibt Positionen nach Rabatt und den Versand mit der Steuerklasse der groessten Position", async () => {
    const big = await createVariant({ priceCents: 3000, stock: 10, vatClass: "reduced" });
    const small = await createVariant({ priceCents: 1000, stock: 10, vatClass: "standard" });
    const { cartToken } = await addToCart(null, big.variantId, 1, "it");
    await addToCart(cartToken, small.variantId, 1, "it");
    const rateId = await createShippingRateRow({ countries: ["IT"], priceCents: 550 });

    const preview = await quoteCheckout({ cartToken, locale: "it", shipToCountry: "IT", customerType: "b2c" });
    expect(preview.selectedShipping).toBeNull();
    expect(preview.totalCents).toBeNull();
    expect(preview.shippingOptions).toHaveLength(1);
    expect(preview.tax?.grossCents).toBe(4000);

    const quote = await quoteCheckout({ cartToken, locale: "it", shipToCountry: "IT", shippingRateId: rateId, customerType: "b2c" });
    const call = taxState.calls.at(-1);
    expect(call?.lines).toEqual([
      { ref: big.variantId, vatClass: "reduced", amountCents: 3000 },
      { ref: small.variantId, vatClass: "standard", amountCents: 1000 },
      { ref: "shipping", vatClass: "reduced", amountCents: 550 },
    ]);
    expect(quote.selectedShipping?.rateId).toBe(rateId);
    expect(quote.totalCents).toBe(4550);
  });

  it("ergaenzt das Laenderpraefix der USt-IdNr. aus dem Rechnungsland, wie bei der Bestellung", async () => {
    const v = await createVariant({ priceCents: 3000, stock: 10 });
    const { cartToken } = await addToCart(null, v.variantId, 1, "de");
    const rateId = await createShippingRateRow({ countries: ["AT", "DE"], priceCents: 700 });
    const base = { cartToken, locale: "de" as const, shipToCountry: "AT", shippingRateId: rateId, customerType: "b2b" as const };

    // Rechnungsland DE, Lieferland AT: Praefix DE.
    await quoteCheckout({ ...base, vatNumber: "123 456 789", billingCountry: "de" });
    expect(taxState.calls.at(-1)).toMatchObject({ vatNumber: "DE123456789", shipToCountry: "AT", customerType: "b2b" });
    // Vorhandenes Praefix bleibt unangetastet; Griechenland wird zu "EL".
    await quoteCheckout({ ...base, vatNumber: "FR12345678901", billingCountry: "DE" });
    expect(taxState.calls.at(-1)?.vatNumber).toBe("FR12345678901");
    await quoteCheckout({ ...base, vatNumber: "123456789", billingCountry: "GR" });
    expect(taxState.calls.at(-1)?.vatNumber).toBe("EL123456789");
    // Ohne Rechnungsland (noch nicht eingegeben) gilt das Lieferland.
    await quoteCheckout({ ...base, vatNumber: "U12345678" });
    expect(taxState.calls.at(-1)?.vatNumber).toBe("ATU12345678");
    // Privatkunden: keine Nummer.
    await quoteCheckout({ ...base, customerType: "b2c", vatNumber: "123456789", billingCountry: "DE" });
    expect(taxState.calls.at(-1)?.vatNumber).toBeNull();

    // Dieselbe Eingabe bei der Bestellung ergibt dieselbe Nummer.
    const billing = { name: "Erika Muster", company: "Muster GmbH", line1: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "DE" };
    const shipping = { name: "Erika Muster", line1: "Ring 1", postalCode: "1010", city: "Wien", country: "AT" };
    const placed = await placeOrder(
      checkoutInput(cartToken, rateId, { locale: "de", customerType: "b2b", vatNumber: "123 456 789", billingAddress: billing, shippingAddress: shipping }),
    );
    expect(taxState.calls.at(-1)).toMatchObject({ vatNumber: "DE123456789", shipToCountry: "AT", customerType: "b2b" });
    const db = await getDb();
    const order = (await db.select().from(orders).where(eq(orders.id, placed.orderId)))[0]!;
    expect(order.vatNumber).toBe("DE123456789");
    expect(order.shippingAddress.country).toBe("AT");
    expect(order.billingAddress.country).toBe("DE");
  });
});

describe("placeOrder", () => {
  async function prepareCart() {
    await updateSettings({ shop: { unpaidOrderTimeoutMinutes: 45 } });
    const supplierId = await createSupplier();
    const a = await createVariant({ priceCents: 2440, stock: 10, weightGrams: 500, costCents: 1000, supplierId, names: { it: "Lampada", de: "Lampe" } });
    const b = await createVariant({ priceCents: 1100, stock: 4, weightGrams: 200, costCents: 400, vatClass: "reduced", names: { it: "Libro" } });
    const { cartToken } = await addToCart(null, a.variantId, 2, "it");
    await addToCart(cartToken, b.variantId, 1, "it");
    const rateId = await createShippingRateRow({ countries: ["IT", "DE"], priceCents: 610, name: "Corriere" });
    return { a, b, cartToken, rateId, supplierId };
  }

  it("legt die Bestellung mit Snapshots, Steuer, Reservierung, Nummer, Token und Storno-Job an", async () => {
    const { a, b, cartToken, rateId, supplierId } = await prepareCart();
    await createDiscountCode({ code: "DIECI", type: "percent", value: 1000 });
    await applyDiscountCode(cartToken, "dieci", "it");

    const before = Date.now();
    const result = await placeOrder(checkoutInput(cartToken, rateId, { locale: "de", customerNote: "  Bitte klingeln  " }));
    expect(result.orderNumber).toMatch(/^O-\d{4}-000001$/);

    const db = await getDb();
    const order = (await db.select().from(orders).where(eq(orders.id, result.orderId)))[0]!;
    expect(order).toMatchObject({
      number: result.orderNumber,
      status: "pending_payment",
      email: "mario.rossi@example.com",
      locale: "de",
      customerType: "b2c",
      discountCode: "DIECI",
      shippingRateId: rateId,
      shippingMethodName: "Corriere",
      itemsNetCents: 5000,
      shippingNetCents: 500,
      discountNetCents: 500,
      taxCents: 992,
      totalCents: 5992,
      refundedCents: 0,
      taxCountry: "IT",
      taxRegime: "ordinario",
      taxTreatment: "domestic",
      customerNote: "Bitte klingeln",
      vatNumberValidated: false,
    });
    expect(order.itemsNetCents + order.shippingNetCents - order.discountNetCents + order.taxCents).toBe(order.totalCents);
    expect(order.shippingAddress).toMatchObject({ name: "Mario Rossi", country: "IT", province: "MI", line2: null });
    expect(order.taxBreakdown).toHaveLength(2);
    expect(order.accessTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(order.accessTokenHash).not.toBe(result.accessToken);
    expect(order.termsAcceptedAt).toBeInstanceOf(Date);

    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, result.orderId));
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.variantId === a.variantId)).toMatchObject({
      productId: a.productId,
      supplierId,
      sku: a.sku,
      supplierSku: `L-${a.sku}`,
      name: "Lampe",
      variantTitle: "Standard",
      quantity: 2,
      vatRateBp: 2200,
      netCents: 3600,
      vatCents: 792,
      grossCents: 4392,
      unitNetCents: 1800,
      unitGrossCents: 2196,
      unitCostCents: 1000,
      weightGrams: 500,
    });
    // Keine deutsche Uebersetzung -> Rueckfall auf die Standardsprache
    expect(items.find((i) => i.variantId === b.variantId)).toMatchObject({ name: "Libro", vatRateBp: 1000, netCents: 900, vatCents: 90, grossCents: 990, supplierId: null });

    expect(await stockOf(a.variantId)).toBe(8);
    expect(await stockOf(b.variantId)).toBe(3);

    const cancelJobs = await jobsOfType("orders.cancel_unpaid");
    expect(cancelJobs).toHaveLength(1);
    expect(cancelJobs[0]?.payload).toEqual({ orderId: result.orderId });
    const delayMinutes = (cancelJobs[0]!.runAt.getTime() - before) / 60_000;
    expect(delayMinutes).toBeGreaterThan(44.9);
    expect(delayMinutes).toBeLessThan(45.5);

    // Warenkorb bleibt bis zur Zahlung erhalten; der Rabattcode zaehlt erst bei Zahlung.
    expect((await getCart(cartToken, "it"))?.lines).toHaveLength(2);
    expect((await db.select().from(discountCodes))[0]?.usedCount).toBe(0);

    const second = await placeOrder(checkoutInput(cartToken, rateId));
    expect(second.orderNumber).toMatch(/^O-\d{4}-000002$/);
  });

  it("ignoriert vom Client mitgeschickte Preise und rechnet mit dem aktuellen Datenbankpreis", async () => {
    const { a, b, cartToken, rateId } = await prepareCart();
    const db = await getDb();
    // Preis wurde nach dem Hineinlegen geaendert: es gilt der Datenbankstand zum Bestellzeitpunkt.
    await db.update(variants).set({ priceCents: 3660 }).where(eq(variants.id, a.variantId));

    const manipulated = {
      ...checkoutInput(cartToken, rateId),
      totalCents: 1,
      discountCents: 99999,
      shippingPriceCents: 0,
      lines: [{ variantId: a.variantId, quantity: 2, unitPriceCents: 1 }],
      items: [{ variantId: b.variantId, priceCents: 0 }],
    };
    const result = await placeOrder(manipulated);
    const order = (await db.select().from(orders).where(eq(orders.id, result.orderId)))[0]!;
    expect(order.totalCents).toBe(2 * 3660 + 1100 + 610);
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, result.orderId));
    expect(items.find((i) => i.variantId === a.variantId)).toMatchObject({ quantity: 2, grossCents: 7320, unitGrossCents: 3660 });
    expect(items.find((i) => i.variantId === b.variantId)?.grossCents).toBe(1100);

    // Eine fremde oder nicht passende Versandart wird abgelehnt statt kostenlos gewaehrt.
    const foreign = await createShippingRateRow({ countries: ["FR"], priceCents: 0 });
    await expectDomainError(placeOrder(checkoutInput(cartToken, foreign)), "shipping_rate_invalid");
  });

  it("blockiert bei nicht verfuegbaren Positionen und laesst den Bestand unberuehrt", async () => {
    const { a, b, cartToken, rateId } = await prepareCart();
    const db = await getDb();
    await db.update(variants).set({ stock: 1 }).where(eq(variants.id, a.variantId));
    const error = await expectDomainError(placeOrder(checkoutInput(cartToken, rateId)), "cart_item_unavailable");
    expect(error.details).toEqual({ variantIds: [a.variantId] });
    expect(await stockOf(a.variantId)).toBe(1);
    expect(await stockOf(b.variantId)).toBe(4);
    expect(await db.select().from(orders)).toHaveLength(0);
    expect(await jobsOfType("orders.cancel_unpaid")).toHaveLength(0);
  });

  it("validiert Pflichtangaben", async () => {
    const { cartToken, rateId } = await prepareCart();
    const base = checkoutInput(cartToken, rateId);
    await expectDomainError(placeOrder({ ...base, termsAccepted: false }), "terms_required");
    await expectDomainError(placeOrder({ ...base, email: "keine-adresse" }), "validation_failed");
    await expectDomainError(placeOrder({ ...base, shippingAddress: { ...base.shippingAddress, postalCode: "123" } }), "validation_failed");
    await expectDomainError(placeOrder({ ...base, customerType: "b2b" }), "vat_number_required");
    await expectDomainError(placeOrder({ ...base, customerType: "b2b", vatNumber: "IT12345678901" }), "sdi_or_pec_required");
    await expectDomainError(placeOrder({ ...base, customerType: "b2b", vatNumber: "IT12345678901", sdiCode: "ABC" }), "validation_failed");
    await expectDomainError(placeOrder({ ...base, invoiceRequested: true }), "codice_fiscale_required");
    await expectDomainError(placeOrder({ ...base, invoiceRequested: true, codiceFiscale: "XYZ" }), "validation_failed");
    await expectDomainError(placeOrder({ ...base, cartToken: "x".repeat(40) }), "cart_not_found");

    await updateSettings({ shop: { shipToCountries: ["IT"] } });
    const german = { name: "Erika Muster", line1: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "DE" };
    await expectDomainError(placeOrder({ ...base, shippingAddress: german }), "country_not_supported");

    const db = await getDb();
    expect(await db.select().from(orders)).toHaveLength(0);

    const ok = await placeOrder({ ...base, invoiceRequested: true, codiceFiscale: "rssmra80a01f205x" });
    const order = (await db.select().from(orders).where(eq(orders.id, ok.orderId)))[0]!;
    expect(order).toMatchObject({ invoiceRequested: true, codiceFiscale: "RSSMRA80A01F205X" });
    const b2b = await placeOrder({ ...base, customerType: "b2b", vatNumber: "12345678901", sdiCode: "abc1234" });
    expect((await db.select().from(orders).where(eq(orders.id, b2b.orderId)))[0]).toMatchObject({ vatNumber: "IT12345678901", sdiCode: "ABC1234" });
  });

  it("gewaehrt Reverse Charge nur bei bestaetigter USt-IdNr.", async () => {
    const { cartToken, rateId } = await prepareCart();
    const german = { name: "Erika Muster", company: "Muster GmbH", line1: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "de" };
    const input = checkoutInput(cartToken, rateId, {
      customerType: "b2b",
      vatNumber: "de 123 456 789",
      billingAddress: german,
      shippingAddress: german,
    });
    const db = await getDb();

    // VIES nicht erreichbar -> nicht validiert, Steuer wird berechnet
    taxState.viesResult = { valid: null };
    const unknown = await placeOrder(input);
    const first = (await db.select().from(orders).where(eq(orders.id, unknown.orderId)))[0]!;
    expect(first).toMatchObject({ vatNumber: "DE123456789", vatNumberValidated: false, taxTreatment: "oss", taxCountry: "DE" });
    expect(first.taxCents).toBeGreaterThan(0);
    expect(taxState.calls.at(-1)).toMatchObject({ vatNumberValidated: false, shipToCountry: "DE", customerType: "b2b" });

    taxState.viesResult = { valid: true };
    const valid = await placeOrder(input);
    const second = (await db.select().from(orders).where(eq(orders.id, valid.orderId)))[0]!;
    expect(second).toMatchObject({ vatNumberValidated: true, taxTreatment: "reverse_charge", taxCents: 0 });
    expect(second.totalCents).toBe(second.itemsNetCents + second.shippingNetCents);
    expect(second.shippingAddress.country).toBe("DE");
  });

  it("rollt bei fehlgeschlagener Reservierung alles zurueck (keine Nummernluecke)", async () => {
    const { a, cartToken, rateId } = await prepareCart();
    const catalog = await import("@/server/catalog");
    const spy = vi.spyOn(catalog, "reserveStock").mockRejectedValueOnce(new DomainError("out_of_stock", "weg", { variantId: a.variantId }));
    await expectDomainError(placeOrder(checkoutInput(cartToken, rateId)), "out_of_stock");
    spy.mockRestore();
    const db = await getDb();
    expect(await db.select().from(orders)).toHaveLength(0);
    const ok = await placeOrder(checkoutInput(cartToken, rateId));
    expect(ok.orderNumber).toMatch(/-000001$/);
  });
});
