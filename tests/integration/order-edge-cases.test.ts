/**
 * Zusammenspiel der Fachmodule in den Faellen, die im Betrieb Geld oder Ware kosten:
 * Rabatt mit mehreren Mengen und zwei Lieferanten, Zeitablauf, doppelte Webhooks, doppeltes Absenden,
 * Rabattkontingent, gefaelschte Events, Erstattung vor Versand, Tracking-Abruf bei API-Lieferanten.
 * Ohne Modul-Mocks; ersetzt sind nur Stripe-SDK, fetch und SMTP.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const smtp = vi.hoisted(() => ({ sent: [] as { to: string; subject: string }[] }));
vi.mock("nodemailer", () => {
  const createTransport = () => ({
    sendMail: async (mail: { to: string; subject: string }) => {
      smtp.sent.push({ to: mail.to, subject: mail.subject });
      return { messageId: `<${smtp.sent.length}@integration.test>` };
    },
  });
  return { default: { createTransport }, createTransport };
});

import { eq } from "drizzle-orm";
import { auditLog, discountCodes, jobs, orderItems, stripeEvents, suppliers, users } from "@/db/schema";
import { audit, listAuditLog } from "@/server/auth";
import { getVariantsByIds } from "@/server/catalog";
import { createDiscountCode, getCart } from "@/server/checkout";
import { listEmailLog } from "@/server/email";
import { runDueJobs, scheduleRecurring } from "@/server/jobs";
import { CANCEL_REASON_SUPERSEDED, getOrderForUser, listOrdersForUserPaged } from "@/server/orders";
import { createCheckoutSession, handleWebhook, refundOrder } from "@/server/payments";
import { getSetupStatus } from "@/server/settings/status";
import { createSupplier, enqueueDueTrackingPolls, registerAdapter, sendPurchaseOrder, updateSupplier } from "@/server/suppliers";
import {
  ADDRESS_IT,
  addProduct,
  addShippingRate,
  addSupplier,
  checkout,
  createWorld,
  destroyWorld,
  documentsOf,
  drainJobs,
  fillCart,
  ledgerOf,
  mailsOf,
  orderRow,
  payOrder,
  paymentsOf,
  purchaseOrdersOf,
  stockOf,
  sum,
  type World,
} from "./harness";

let world: World;

afterEach(async () => {
  smtp.sent.length = 0;
  await destroyWorld();
});

async function jobsOfType(type: string) {
  return (await world.db.select().from(jobs)).filter((job) => job.type === type);
}

/** Stellt einen eingeplanten Job sofort faellig (simuliert das Verstreichen der Frist). */
async function makeDue(type: string): Promise<void> {
  await world.db.update(jobs).set({ runAt: new Date(Date.now() - 1000) }).where(eq(jobs.type, type));
}

describe("Rabattcode und mehrere Mengen", () => {
  it("berechnet bei Stripe exakt den Bestellwert und teilt die Bestellung auf zwei Lieferanten auf", async () => {
    world = await createWorld({ regime: "ordinario" });
    const alfa = await addSupplier("ALFA");
    const beta = await addSupplier("BETA");
    const lamp = await addProduct({ name: "Lampada", priceCents: 1999, costCents: 800, stock: 10, supplierId: alfa });
    const book = await addProduct({ name: "Libro illustrato", priceCents: 549, costCents: 200, stock: 10, supplierId: beta, vatClass: "super_reduced" });
    const rateId = await addShippingRate(590);
    await createDiscountCode({ code: "BENVENUTO10", type: "percent", value: 1000 });

    const cartToken = await fillCart(
      [
        { variantId: lamp.variantId, quantity: 3 },
        { variantId: book.variantId, quantity: 2 },
      ],
      "benvenuto10",
    );
    const cart = await getCart(cartToken, "it");
    // 3 x 19,99 + 2 x 5,49 = 70,95; 10 % Rabatt.
    expect(cart).toMatchObject({ subtotalCents: 7095, discountCode: "BENVENUTO10" });
    expect(cart!.discountCents).toBeGreaterThanOrEqual(709);
    expect(cart!.discountCents).toBeLessThanOrEqual(710);

    const placed = await checkout(cartToken, rateId);
    const order = await orderRow(world, placed.orderId);
    expect(order.totalCents).toBe(7095 - cart!.discountCents + 590);
    expect(order.discountCode).toBe("BENVENUTO10");
    expect(order.itemsNetCents + order.shippingNetCents - order.discountNetCents + order.taxCents).toBe(order.totalCents);
    // Zwei Steuersaetze (22 % und 4 %); je Satz netto + Steuer = brutto.
    expect(order.taxBreakdown.map((b) => b.rateBp).sort((a, b) => a - b)).toEqual([400, 2200]);
    expect(sum(order.taxBreakdown.map((b) => b.grossCents))).toBe(order.totalCents);

    const items = await world.db.select().from(orderItems).where(eq(orderItems.orderId, placed.orderId));
    expect(items.map((i) => i.position).sort()).toEqual([0, 1]);
    expect(sum(items.map((i) => i.grossCents))).toBe(7095 - cart!.discountCents);
    for (const item of items) expect(item.netCents + item.vatCents).toBe(item.grossCents);

    const paid = await payOrder(world, placed);
    // Summe der Stripe-Positionen (Menge x Einzelbetrag) = Bestellwert, obwohl der Rabatt nicht durch die Menge teilbar ist.
    expect(world.stripe.lineItemTotal(paid.sessionId)).toBe(order.totalCents);
    const params = world.stripe.sessionParams.get(paid.sessionId)!;
    for (const line of params.line_items ?? []) {
      expect(Number.isInteger(line.price_data?.unit_amount)).toBe(true);
      expect(line.price_data?.unit_amount).toBeGreaterThan(0);
    }
    await drainJobs(world);

    const [document] = await documentsOf(world, placed.orderId);
    expect(document).toMatchObject({ type: "receipt", totalCents: order.totalCents, taxCents: order.taxCents });
    // Dokumentzeilen in der Reihenfolge der Bestellung, danach Versand.
    expect(document!.lines.map((l) => l.sku)).toEqual([lamp.sku, book.sku, null]);
    const sales = await ledgerOf(world, placed.orderId, "sale");
    expect(sales).toHaveLength(2);
    expect(sum(sales.map((e) => e.amountCents))).toBe(order.totalCents);
    expect(sum(sales.map((e) => e.vatCents))).toBe(order.taxCents);

    // Je Lieferant eine Bestellung mit dessen Positionen und Kosten.
    const pos = await purchaseOrdersOf(world, placed.orderId);
    expect(pos.map((p) => [p.supplierId, p.costCents, p.status])).toEqual([
      [alfa, 2400, "sent"],
      [beta, 400, "sent"],
    ]);
    expect((await mailsOf(world, "supplier_purchase_order")).map((m) => m.to).sort()).toEqual(["ordini@alfa.example", "ordini@beta.example"]);
    expect(await stockOf(world, lamp.variantId)).toBe(7);
    expect(await stockOf(world, book.variantId)).toBe(8);
    // Der Code ist genau einmal eingeloest.
    const [code] = await world.db.select().from(discountCodes);
    expect(code!.usedCount).toBe(1);
  });

  it("reserviert das Kontingent (maxUses) schon bei der Bestellung und gibt es nach Stornierung wieder frei", async () => {
    world = await createWorld({ regime: "forfettario" });
    const product = await addProduct({ name: "Tazza", priceCents: 1500, costCents: 500, stock: 10, supplierId: await addSupplier("ALFA") });
    const rateId = await addShippingRate(500);
    await createDiscountCode({ code: "UNAVOLTA", type: "fixed", value: 300, maxUses: 1 });

    // Zwei Kunden haben den Code im Warenkorb, bevor einer bezahlt hat.
    const cartA = await fillCart([{ variantId: product.variantId, quantity: 1 }], "UNAVOLTA");
    const cartB = await fillCart([{ variantId: product.variantId, quantity: 1 }], "UNAVOLTA");
    const first = await checkout(cartA, rateId);
    await expect(checkout(cartB, rateId, { email: "altro@example.com" })).rejects.toMatchObject({ code: "discount_exhausted" });
    expect(await stockOf(world, product.variantId)).toBe(9);

    // Die erste Bestellung laeuft ab: das Kontingent ist wieder frei.
    await makeDue("orders.cancel_unpaid");
    await drainJobs(world);
    expect((await orderRow(world, first.orderId)).status).toBe("cancelled");
    const second = await checkout(cartB, rateId, { email: "altro@example.com" });
    await payOrder(world, second);
    await drainJobs(world);
    expect((await world.db.select().from(discountCodes))[0]!.usedCount).toBe(1);
    expect((await mailsOf(world, "admin_alert")).map((m) => m.subject)).toEqual([]);
  });
});

describe("Zeitablauf ohne Zahlung", () => {
  it("storniert die Bestellung, schliesst die Stripe-Session und bucht den Bestand zurueck", async () => {
    world = await createWorld({ regime: "forfettario" });
    const product = await addProduct({ name: "Vaso", priceCents: 2500, costCents: 900, stock: 3, supplierId: await addSupplier("ALFA") });
    const rateId = await addShippingRate(500);
    const placed = await checkout(await fillCart([{ variantId: product.variantId, quantity: 2 }]), rateId);
    const { sessionId } = await createCheckoutSession({ orderId: placed.orderId, accessToken: placed.accessToken });
    expect(await stockOf(world, product.variantId)).toBe(1);

    // Vor Ablauf der Frist passiert nichts.
    expect(await runDueJobs()).toBe(0);
    const [cancelJob] = await jobsOfType("orders.cancel_unpaid");
    expect(cancelJob!.runAt.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);

    await makeDue("orders.cancel_unpaid");
    await drainJobs(world);

    const order = await orderRow(world, placed.orderId);
    expect(order).toMatchObject({ status: "cancelled", cancelReason: "timeout", paidAt: null });
    expect(order.cancelledAt).toBeInstanceOf(Date);
    expect(await stockOf(world, product.variantId)).toBe(3);
    expect(world.stripe.sessions.get(sessionId)?.status).toBe("expired");
    // Nichts wurde verbucht oder bestellt, und der Kunde erhaelt bei reinem Zeitablauf keine Mail.
    expect(await documentsOf(world, placed.orderId)).toHaveLength(0);
    expect(await ledgerOf(world, placed.orderId)).toHaveLength(0);
    expect(await purchaseOrdersOf(world, placed.orderId)).toHaveLength(0);
    expect(await paymentsOf(world, placed.orderId)).toHaveLength(0);
    expect(await mailsOf(world)).toHaveLength(0);
    await expect(createCheckoutSession({ orderId: placed.orderId, accessToken: placed.accessToken })).rejects.toMatchObject({ code: "order_not_payable" });

    // Der wiederkehrende Lauf reiht die erledigte Stornierung nicht erneut ein.
    await scheduleRecurring();
    expect(await jobsOfType("orders.cancel_unpaid")).toHaveLength(1);
  });

  it("storniert nicht, wenn die Session bereits bezahlt ist und nur der Webhook noch fehlt", async () => {
    world = await createWorld({ regime: "forfettario" });
    const product = await addProduct({ name: "Vaso", priceCents: 2500, costCents: 900, stock: 3, supplierId: null });
    const placed = await checkout(await fillCart([{ variantId: product.variantId, quantity: 1 }]), await addShippingRate(500));
    const { sessionId } = await createCheckoutSession({ orderId: placed.orderId, accessToken: placed.accessToken });
    const session = world.stripe.pay(sessionId);

    await makeDue("orders.cancel_unpaid");
    await runDueJobs();
    // Der Job scheitert bewusst (wird spaeter wiederholt); die Bestellung bleibt offen und der Bestand reserviert.
    expect((await orderRow(world, placed.orderId)).status).toBe("pending_payment");
    expect((await jobsOfType("orders.cancel_unpaid"))[0]).toMatchObject({ status: "pending", lastError: expect.stringContaining("checkout_already_completed") });
    expect(await stockOf(world, product.variantId)).toBe(2);

    const event = world.stripe.event("checkout.session.completed", session);
    await handleWebhook(event.body, event.signature);
    expect((await orderRow(world, placed.orderId)).status).toBe("paid");
  });
});

describe("Webhooks", () => {
  it("verarbeitet ein doppelt zugestelltes Event nur einmal", async () => {
    world = await createWorld({ regime: "ordinario" });
    const product = await addProduct({ name: "Lampada", priceCents: 4990, costCents: 2100, stock: 5, supplierId: await addSupplier("ALFA") });
    const placed = await checkout(await fillCart([{ variantId: product.variantId, quantity: 1 }]), await addShippingRate(590));
    const paid = await payOrder(world, placed);
    await drainJobs(world);

    const snapshot = async () => ({
      order: await orderRow(world, placed.orderId),
      payments: (await paymentsOf(world, placed.orderId)).length,
      documents: (await documentsOf(world, placed.orderId)).length,
      ledger: (await ledgerOf(world, placed.orderId)).length,
      purchaseOrders: (await purchaseOrdersOf(world, placed.orderId)).length,
      mails: (await mailsOf(world)).length,
      jobs: (await world.db.select().from(jobs)).length,
      stock: await stockOf(world, product.variantId),
    });
    const before = await snapshot();

    // Dieselbe Zustellung noch einmal (gleiche Event-ID, gleiche Signatur).
    expect(await handleWebhook(paid.event.body, paid.event.signature)).toEqual({ handled: false, type: "checkout.session.completed" });
    // Ein zweites Event zur selben Zahlung (andere ID) loest ebenfalls nichts doppelt aus.
    const again = world.stripe.event("checkout.session.async_payment_succeeded", { ...world.stripe.sessions.get(paid.sessionId)! });
    expect(await handleWebhook(again.body, again.signature)).toEqual({ handled: true, type: "checkout.session.async_payment_succeeded" });
    await drainJobs(world);

    expect(await snapshot()).toEqual(before);
    expect(await world.db.select().from(stripeEvents)).toHaveLength(2);
    expect(await mailsOf(world, "admin_alert")).toHaveLength(0);
  });

  it("lehnt gefaelschte Signaturen ab und verbucht keine Zahlung mit abweichendem Betrag", async () => {
    world = await createWorld({ regime: "forfettario" });
    const product = await addProduct({ name: "Lampada", priceCents: 4990, costCents: 2100, stock: 5, supplierId: null });
    const placed = await checkout(await fillCart([{ variantId: product.variantId, quantity: 1 }]), await addShippingRate(590));
    const { sessionId } = await createCheckoutSession({ orderId: placed.orderId, accessToken: placed.accessToken });
    const session = world.stripe.pay(sessionId);

    const event = world.stripe.event("checkout.session.completed", session);
    await expect(handleWebhook(event.body.replace('"paid"', '"paid" '), event.signature)).rejects.toMatchObject({ code: "invalid_signature" });
    await expect(handleWebhook(event.body, "t=1,v1=00")).rejects.toMatchObject({ code: "invalid_signature" });
    await expect(handleWebhook(event.body, null)).rejects.toMatchObject({ code: "invalid_signature" });
    expect((await orderRow(world, placed.orderId)).status).toBe("pending_payment");

    // Korrekt signiert, aber Stripe meldet einen anderen Betrag als den Bestellwert.
    const tampered = world.stripe.event("checkout.session.completed", { ...session, amount_total: 100 });
    await expect(handleWebhook(tampered.body, tampered.signature)).rejects.toMatchObject({ code: "amount_mismatch" });
    expect((await orderRow(world, placed.orderId)).status).toBe("pending_payment");
    expect(await paymentsOf(world, placed.orderId)).toHaveLength(0);
    await drainJobs(world);
    // Der Betreiber wird einmal und lesbar informiert.
    const alerts = await mailsOf(world, "admin_alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.subject).toContain(placed.orderNumber);
    expect(alerts[0]!.subject).not.toContain("amount_mismatch");
    const [stored] = await world.db.select().from(stripeEvents).where(eq(stripeEvents.id, tampered.id));
    expect(stored).toMatchObject({ processedAt: null, error: expect.stringContaining("weicht vom Bestellwert ab") });
  });
});

describe("Doppeltes Absenden desselben Warenkorbs", () => {
  it("ersetzt die aeltere unbezahlte Bestellung, statt den Bestand zweimal zu reservieren", async () => {
    world = await createWorld({ regime: "forfettario" });
    const product = await addProduct({ name: "Sedia", priceCents: 8900, costCents: 4000, stock: 2, supplierId: null });
    const rateId = await addShippingRate(900);
    const cartToken = await fillCart([{ variantId: product.variantId, quantity: 2 }]);

    const first = await checkout(cartToken, rateId);
    const firstSession = await createCheckoutSession({ orderId: first.orderId, accessToken: first.accessToken });
    // Zweiter Klick: ohne Ersetzung waere der Bestand (2) bereits vollstaendig reserviert.
    const second = await checkout(cartToken, rateId);

    expect(second.orderId).not.toBe(first.orderId);
    expect(await orderRow(world, first.orderId)).toMatchObject({ status: "cancelled", cancelReason: CANCEL_REASON_SUPERSEDED });
    expect((await orderRow(world, second.orderId)).status).toBe("pending_payment");
    expect(await stockOf(world, product.variantId)).toBe(0);
    expect(world.stripe.sessions.get(firstSession.sessionId)?.status).toBe("expired");
    // Die ersetzte Bestellung loest keine Stornomail aus.
    await drainJobs(world);
    expect(await mailsOf(world, "order_cancelled")).toHaveLength(0);

    await payOrder(world, second);
    await drainJobs(world);
    expect((await orderRow(world, second.orderId)).status).toBe("paid");
    // Produkt ohne Lieferant: der Betreiber wird in der Shopsprache darauf hingewiesen.
    expect((await mailsOf(world, "admin_alert")).map((m) => m.subject)).toEqual([`[Bottega Uno] Avviso: Articoli dell'ordine senza fornitore (${second.orderNumber})`]);
    expect((await getCart(cartToken, "it"))?.lines ?? []).toHaveLength(0);
    expect(await stockOf(world, product.variantId)).toBe(0);
  });

  it("verweigert die neue Bestellung, wenn die erste bereits bezahlt wird", async () => {
    world = await createWorld({ regime: "forfettario" });
    const product = await addProduct({ name: "Sedia", priceCents: 8900, costCents: 4000, stock: 5, supplierId: null });
    const rateId = await addShippingRate(900);
    const cartToken = await fillCart([{ variantId: product.variantId, quantity: 1 }]);
    const first = await checkout(cartToken, rateId);
    const { sessionId } = await createCheckoutSession({ orderId: first.orderId, accessToken: first.accessToken });
    world.stripe.pay(sessionId);

    await expect(checkout(cartToken, rateId)).rejects.toMatchObject({ code: "checkout_already_completed" });
    expect((await orderRow(world, first.orderId)).status).toBe("pending_payment");
    expect(await stockOf(world, product.variantId)).toBe(4);
  });
});

describe("Erstattung vor dem Versand", () => {
  it("gibt den Bestand frei und uebermittelt danach nichts mehr an den Lieferanten", async () => {
    world = await createWorld({ regime: "forfettario" });
    // Lieferant ohne automatische Weiterleitung: die Lieferantenbestellung wartet auf die Verwaltung.
    const supplier = await createSupplier({ code: "GAMMA", name: "Fornitore Gamma", type: "manual", orderEmail: "ordini@gamma.example", autoForward: false });
    const product = await addProduct({ name: "Tavolo", priceCents: 12000, costCents: 6000, stock: 4, supplierId: supplier.id });
    const placed = await checkout(await fillCart([{ variantId: product.variantId, quantity: 1 }]), await addShippingRate(1500));
    const paid = await payOrder(world, placed);
    await drainJobs(world);
    const [po] = await purchaseOrdersOf(world, placed.orderId);
    expect(po).toMatchObject({ status: "pending", sentAt: null });
    expect(await stockOf(world, product.variantId)).toBe(3);

    await refundOrder({ orderId: placed.orderId, amountCents: 13500 });
    const refundEvent = world.stripe.event("refund.updated", world.stripe.settleRefund(world.stripe.refundList[0]!.id));
    await handleWebhook(refundEvent.body, refundEvent.signature);
    // Dasselbe Ergebnis kommt zusaetzlich als charge.refunded: keine doppelte Gutschrift.
    const chargeEvent = world.stripe.event("charge.refunded", world.stripe.chargeObject(paid.paymentIntentId));
    await handleWebhook(chargeEvent.body, chargeEvent.signature);
    await drainJobs(world);

    expect(await orderRow(world, placed.orderId)).toMatchObject({ status: "refunded", refundedCents: 13500 });
    expect(await stockOf(world, product.variantId)).toBe(4);
    expect((await documentsOf(world, placed.orderId)).map((d) => [d.type, d.totalCents])).toEqual([
      ["receipt", 13500],
      ["credit_note", -13500],
    ]);
    // Betreiber erhaelt den Hinweis auf die offene Lieferantenbestellung.
    const alerts = await mailsOf(world, "admin_alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.subject).toContain(placed.orderNumber);

    // Ein spaeterer Versuch, die Bestellung doch noch zu uebermitteln, storniert sie stattdessen.
    await sendPurchaseOrder(po!.id, { automatic: false });
    await drainJobs(world);
    expect((await purchaseOrdersOf(world, placed.orderId))[0]).toMatchObject({ status: "cancelled", cancelReason: "order_refunded", sentAt: null });
    expect(await mailsOf(world, "supplier_purchase_order")).toHaveLength(0);
    expect(await ledgerOf(world, placed.orderId, "supplier_cost")).toHaveLength(0);
  });
});

describe("Tracking-Abruf bei API-Lieferanten", () => {
  it("plant den Abruf fuer uebermittelte Bestellungen ohne Sendung ein und setzt die Bestellung auf versendet", async () => {
    world = await createWorld({ regime: "forfettario" });
    const submitted: string[] = [];
    let trackingReady = false;
    registerAdapter({
      key: "integration_api",
      capabilities: { catalog: false, orders: true, tracking: true },
      fetchCatalog: async () => ({ columns: [], rows: [] }),
      submitOrder: async (_ctx, po) => {
        submitted.push(po.number);
        return { status: "sent", supplierReference: `EXT-${po.number}`, shippingCostCents: 450 };
      },
      fetchTracking: async () => (trackingReady ? [{ carrier: "BRT", trackingNumber: "123456789012" }] : []),
    });
    const supplier = await createSupplier({ code: "DELTA", name: "Delta API", type: "api", adapter: "integration_api", autoForward: true, country: "IT" });
    // Katalogabgleich ist gelaufen: Bestand bekannt, sonst haelt das Control Center die automatische Bestellung an.
    await world.db.update(suppliers).set({ lastSyncAt: new Date() }).where(eq(suppliers.id, supplier.id));
    const product = await addProduct({ name: "Zaino", priceCents: 6000, costCents: 2500, stock: 4, supplierId: supplier.id });
    const placed = await checkout(await fillCart([{ variantId: product.variantId, quantity: 1 }]), await addShippingRate(500));
    await payOrder(world, placed);
    await drainJobs(world);

    const [po] = await purchaseOrdersOf(world, placed.orderId);
    expect(submitted).toEqual([po!.number]);
    expect(po).toMatchObject({ status: "sent", sentVia: "api", supplierReference: `EXT-${po!.number}`, shippingCostCents: 450 });
    expect((await ledgerOf(world, placed.orderId, "supplier_cost")).map((e) => e.amountCents)).toEqual([-2950]);

    // Wiederkehrender Lauf: ein Abruf je Bestellung und Zeitfenster.
    await scheduleRecurring();
    await scheduleRecurring();
    expect(await jobsOfType("supplier.poll_tracking")).toHaveLength(1);
    await drainJobs(world);
    expect((await orderRow(world, placed.orderId)).status).toBe("paid");

    // Der Lieferant meldet die Sendung: der naechste Abruf erfasst sie.
    trackingReady = true;
    const nextWindow = new Date(Date.now() + 61 * 60_000);
    expect(await enqueueDueTrackingPolls(nextWindow)).toBe(1);
    await drainJobs(world);
    expect((await orderRow(world, placed.orderId)).status).toBe("shipped");
    expect((await purchaseOrdersOf(world, placed.orderId))[0]!.status).toBe("shipped");
    expect(await mailsOf(world, "order_shipped")).toHaveLength(1);
    // Mit Sendung wird nicht weiter abgefragt; inaktive Adapter-Lieferanten ebenfalls nicht.
    expect(await enqueueDueTrackingPolls(new Date(Date.now() + 130 * 60_000))).toBe(0);
    await updateSupplier(supplier.id, { active: false });
  });
});

describe("Lesefunktionen fuer die Seiten", () => {
  it("liefert Varianten, Bestellungen eines Kontos, Protokolle und den Einrichtungsstatus", async () => {
    world = await createWorld({ regime: "forfettario" });

    // Einrichtungsstatus vor der Einrichtung: Firmendaten vollstaendig, aber weder Tarif noch Produkt noch Admin.
    let status = await getSetupStatus();
    expect(status).toMatchObject({ ready: false, stripeMode: "test", smtpConfigured: true, shippingRateCount: 0, activeProductCount: 0, adminCount: 0 });
    expect(status.company).toEqual({ complete: true, missing: [] });
    const open = () => status.items.filter((item) => !item.done && item.required).map((item) => item.key);
    expect(open()).toEqual(["shipping_rates", "products", "admin_account"]);
    for (const item of status.items) {
      expect(item.label.length).toBeGreaterThan(3);
      if (item.href) expect(item.href.startsWith("/admin")).toBe(true);
    }

    const supplierId = await addSupplier("ALFA");
    const product = await addProduct({ name: "Lampada", priceCents: 4990, costCents: 2100, stock: 5, supplierId });
    const rateId = await addShippingRate(590);
    const [admin] = await world.db
      .insert(users)
      .values({ email: "admin@bottega.example", role: "admin", passwordHash: "x", totpEnabledAt: new Date() })
      .returning({ id: users.id });
    const [customer] = await world.db.insert(users).values({ email: "cliente@example.com", role: "customer", passwordHash: "x" }).returning({ id: users.id });
    status = await getSetupStatus();
    expect(status).toMatchObject({ ready: true, shippingRateCount: 1, activeProductCount: 1, adminCount: 1, adminWithMfaCount: 1 });
    expect(open()).toEqual([]);

    // Varianten per ID (Reihenfolge wie angefragt, Unbekanntes fehlt).
    const unknownId = "00000000-0000-4000-8000-000000000000";
    const found = await getVariantsByIds([unknownId, product.variantId, "kaputt", product.variantId], "de");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: product.variantId, productId: product.productId, productName: "Lampada", priceCents: 4990, available: true, stock: 5, vatClass: "standard" });

    // Drei Bestellungen eines Kontos, eine davon bezahlt.
    const placed = [];
    for (let i = 0; i < 3; i++) {
      placed.push(await checkout(await fillCart([{ variantId: product.variantId, quantity: 1 }]), rateId, { userId: customer!.id }));
    }
    await payOrder(world, placed[0]!);
    await drainJobs(world);

    const page1 = await listOrdersForUserPaged(customer!.id, { page: 1, pageSize: 2 });
    expect(page1).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    const page2 = await listOrdersForUserPaged(customer!.id, { page: 2, pageSize: 2 });
    expect(page2.items).toHaveLength(1);
    expect(new Set([...page1.items, ...page2.items].map((o) => o.id)).size).toBe(3);
    expect((await listOrdersForUserPaged(admin!.id)).total).toBe(0);
    expect((await listOrdersForUserPaged("keine-uuid")).items).toEqual([]);
    // Fremde Bestellungen sind ueber das Konto nicht abrufbar.
    expect((await getOrderForUser(customer!.id, placed[0]!.orderNumber))?.status).toBe("paid");
    expect(await getOrderForUser(admin!.id, placed[0]!.orderNumber)).toBeNull();

    // E-Mail-Protokoll.
    const sentMails = await listEmailLog({ status: "sent" });
    expect(sentMails.total).toBe(2);
    expect((await listEmailLog({ template: "order_confirmation" })).items.map((m) => m.to)).toEqual(["cliente@example.com"]);
    expect((await listEmailLog({ to: "ALFA.example" })).total).toBe(1);
    expect((await listEmailLog({ entity: "order", entityId: placed[0]!.orderId })).total).toBe(1);
    expect((await listEmailLog({ status: "failed" })).total).toBe(0);
    expect((await listEmailLog(undefined, { page: 2, pageSize: 1 })).items).toHaveLength(1);

    // Audit-Log.
    await world.db.delete(auditLog);
    await audit({ action: "order.note_changed", entity: "order", entityId: placed[0]!.orderId, data: { note: "x" } });
    await audit({ action: "order.cancelled", entity: "order", entityId: placed[1]!.orderId });
    await audit({ action: "settings.updated", entity: "settings", data: { password: "geheim" } });
    expect((await listAuditLog()).total).toBe(3);
    expect((await listAuditLog({ action: "order.*" })).total).toBe(2);
    expect((await listAuditLog({ action: "order.cancelled" })).items.map((e) => e.entityId)).toEqual([placed[1]!.orderId]);
    expect((await listAuditLog({ entity: "order", entityId: placed[0]!.orderId })).total).toBe(1);
    expect((await listAuditLog({ from: new Date(Date.now() + 60_000) })).total).toBe(0);
    expect((await listAuditLog({ actorId: "keine-uuid" })).total).toBe(0);
    const settingsEntry = (await listAuditLog({ entity: "settings" })).items[0]!;
    expect(JSON.stringify(settingsEntry.data)).not.toContain("geheim");
    expect((await listAuditLog(undefined, { page: 2, pageSize: 2 })).items).toHaveLength(1);

    // Rechnungsadresse des Kontos bleibt unveraendert in der Bestellung.
    expect((await orderRow(world, placed[0]!.orderId)).billingAddress).toMatchObject({ name: ADDRESS_IT.name, country: "IT" });
  });
});
