/**
 * Vollstaendiger Bestellablauf ueber alle Fachmodule ohne Modul-Mocks:
 * Produkt + Lieferant -> Warenkorb -> placeOrder -> Stripe-Checkout -> signierter Webhook -> Jobs
 * -> Beleg/Rechnung, Journal, Lieferantenbestellung, Mails -> Versand -> Teil- und Vollerstattung.
 * Ersetzt sind nur Stripe-SDK (FakeStripe), fetch (VIES) und der SMTP-Transport.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const smtp = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; attachments: { filename: string }[] }[] }));
vi.mock("nodemailer", () => {
  const createTransport = () => ({
    sendMail: async (mail: { to: string; subject: string; attachments?: { filename: string }[] }) => {
      smtp.sent.push({ to: mail.to, subject: mail.subject, attachments: mail.attachments ?? [] });
      return { messageId: `<${smtp.sent.length}@integration.test>` };
    },
  });
  return { default: { createTransport }, createTransport };
});

import type { CheckoutInput } from "@/server/contracts";
import { getOrderByAccessToken } from "@/server/orders";
import { handleWebhook, refundOrder } from "@/server/payments";
import { recordShipment } from "@/server/suppliers";
import {
  ADDRESS_DE,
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
  refundsOf,
  stockOf,
  sum,
  SUPPORT_EMAIL,
  xmlAmounts,
  type Regime,
  type World,
} from "./harness";

type Scenario = {
  title: string;
  regime: Regime;
  ossRegistered?: boolean;
  checkout: Partial<CheckoutInput>;
  expected: {
    treatment: string;
    taxCountry: string;
    document: "receipt" | "invoice";
    totalCents: number;
    taxCents: number;
    /** Steuersaetze der Bestellung in Basispunkten. */
    rates: number[];
    fatturapa: boolean;
    /** Erwartete VIES-Abfrage (nur Geschaeftskunden). */
    vies: { countryCode: string; vatNumber: string } | null;
  };
};

/* Artikel 49,90 EUR + Versand 5,90 EUR (Endpreise inkl. Steuer). */
const PRICE = 4990;
const SHIPPING = 590;

const SCENARIOS: Scenario[] = [
  {
    title: "forfettario, Inland B2C: Beleg ohne IVA",
    regime: "forfettario",
    checkout: {},
    expected: { treatment: "forfettario_no_vat", taxCountry: "IT", document: "receipt", totalCents: 5580, taxCents: 0, rates: [0], fatturapa: false, vies: null },
  },
  {
    title: "ordinario, Inland B2C: Beleg mit 22 % IVA",
    regime: "ordinario",
    checkout: {},
    // 4990 / 1,22 = 4090 netto (900 IVA); 590 / 1,22 = 484 netto (106 IVA).
    expected: { treatment: "domestic", taxCountry: "IT", document: "receipt", totalCents: 5580, taxCents: 1006, rates: [2200], fatturapa: false, vies: null },
  },
  {
    title: "ordinario mit OSS, B2C nach Deutschland: 19 % des Bestimmungslandes",
    regime: "ordinario",
    ossRegistered: true,
    checkout: { billingAddress: ADDRESS_DE, shippingAddress: ADDRESS_DE },
    // 4990 / 1,19 = 4193 netto (797 USt); 590 / 1,19 = 496 netto (94 USt).
    expected: { treatment: "oss", taxCountry: "DE", document: "receipt", totalCents: 5580, taxCents: 891, rates: [1900], fatturapa: false, vies: null },
  },
  {
    title: "ordinario, B2B nach Deutschland mit gueltiger USt-IdNr.: Reverse Charge",
    regime: "ordinario",
    checkout: {
      customerType: "b2b",
      vatNumber: "DE123456789",
      billingAddress: { ...ADDRESS_DE, company: "Muster GmbH" },
      shippingAddress: { ...ADDRESS_DE, company: "Muster GmbH" },
    },
    // Der Kunde zahlt netto: 4090 + 484.
    expected: { treatment: "reverse_charge", taxCountry: "DE", document: "invoice", totalCents: 4574, taxCents: 0, rates: [0], fatturapa: false, vies: { countryCode: "DE", vatNumber: "123456789" } },
  },
  {
    title: "ordinario, italienischer Geschaeftskunde mit Codice destinatario: Rechnung mit FatturaPA",
    regime: "ordinario",
    checkout: {
      customerType: "b2b",
      vatNumber: "IT01234567897",
      sdiCode: "ABC1234",
      billingAddress: { ...ADDRESS_IT, company: "Officina Bianchi S.r.l." },
      shippingAddress: { ...ADDRESS_IT, company: "Officina Bianchi S.r.l." },
    },
    expected: { treatment: "domestic", taxCountry: "IT", document: "invoice", totalCents: 5580, taxCents: 1006, rates: [2200], fatturapa: true, vies: { countryCode: "IT", vatNumber: "01234567897" } },
  },
];

let world: World;

afterEach(async () => {
  smtp.sent.length = 0;
  await destroyWorld();
});

/** Cent-genaue Uebereinstimmung von Bestellung, Stripe, Zahlung, Dokument und Journal. */
async function assertMoneyConsistent(orderId: string, sessionId: string): Promise<void> {
  const order = await orderRow(world, orderId);
  // Bestellung in sich: total = itemsNet + shippingNet - discountNet + tax; Steueraufstellung ergibt dieselben Summen.
  expect(order.itemsNetCents + order.shippingNetCents - order.discountNetCents + order.taxCents).toBe(order.totalCents);
  expect(sum(order.taxBreakdown.map((b) => b.grossCents))).toBe(order.totalCents);
  expect(sum(order.taxBreakdown.map((b) => b.vatCents))).toBe(order.taxCents);
  for (const group of order.taxBreakdown) expect(group.netCents + group.vatCents).toBe(group.grossCents);

  // Stripe hat exakt den Bestellwert berechnet.
  expect(world.stripe.lineItemTotal(sessionId)).toBe(order.totalCents);
  expect(world.stripe.sessions.get(sessionId)?.amount_total).toBe(order.totalCents);

  // Zahlung.
  const paymentRows = await paymentsOf(world, orderId);
  expect(paymentRows).toHaveLength(1);
  expect(paymentRows[0]).toMatchObject({ amountCents: order.totalCents, status: "succeeded", livemode: false, currency: "EUR" });

  // Verkaufsdokument.
  const sales = (await documentsOf(world, orderId)).filter((d) => d.type !== "credit_note");
  expect(sales).toHaveLength(1);
  const document = sales[0]!;
  expect(document.totalCents).toBe(order.totalCents);
  expect(document.taxCents).toBe(order.taxCents);
  expect(document.netCents + document.taxCents).toBe(document.totalCents);
  expect(sum(document.lines.map((l) => l.grossCents))).toBe(order.totalCents);
  expect(sum(document.lines.map((l) => l.vatCents))).toBe(order.taxCents);

  // Journal: Umsatz brutto = Bestellwert, enthaltene Steuer = Steuer der Bestellung.
  const sales_entries = await ledgerOf(world, orderId, "sale");
  expect(sum(sales_entries.map((e) => e.amountCents))).toBe(order.totalCents);
  expect(sum(sales_entries.map((e) => e.vatCents))).toBe(order.taxCents);
  for (const entry of sales_entries) expect(entry.invoiceId).toBe(document.id);
}

describe.each(SCENARIOS)("Bestellablauf: $title", (scenario) => {
  it("laeuft von der Bestellung ueber Zahlung, Versand und Erstattungen centgenau durch", async () => {
    world = await createWorld({ regime: scenario.regime, ossRegistered: scenario.ossRegistered, viesValid: true });
    const supplierId = await addSupplier("ALFA");
    const product = await addProduct({ name: "Lampada da tavolo", priceCents: PRICE, costCents: 2100, stock: 5, supplierId });
    const rateId = await addShippingRate(SHIPPING);

    /* ---------------- Bestellung ---------------- */
    const cartToken = await fillCart([{ variantId: product.variantId, quantity: 1 }]);
    const placed = await checkout(cartToken, rateId, scenario.checkout);
    const { expected } = scenario;

    let order = await orderRow(world, placed.orderId);
    expect(order).toMatchObject({
      status: "pending_payment",
      taxRegime: scenario.regime,
      taxTreatment: expected.treatment,
      taxCountry: expected.taxCountry,
      totalCents: expected.totalCents,
      taxCents: expected.taxCents,
    });
    expect(order.taxBreakdown.map((b) => b.rateBp).sort()).toEqual(expected.rates);
    expect(order.cartId).not.toBeNull();
    expect(await stockOf(world, product.variantId)).toBe(4);
    expect(world.viesCalls).toEqual(expected.vies ? [expected.vies] : []);

    /* ---------------- Zahlung ---------------- */
    const paid = await payOrder(world, placed);
    await drainJobs(world);

    order = await orderRow(world, placed.orderId);
    expect(order.status).toBe("paid");
    expect(order.paidAt).toBeInstanceOf(Date);
    expect(order.stripePaymentIntentId).toBe(paid.paymentIntentId);
    await assertMoneyConsistent(placed.orderId, paid.sessionId);

    // Beleg bzw. Rechnung mit fortlaufender Nummer.
    const [document] = await documentsOf(world, placed.orderId);
    expect(document).toMatchObject({ type: expected.document, number: 1, taxTreatment: expected.treatment, taxCountry: expected.taxCountry });
    expect(document!.fullNumber).toMatch(expected.document === "invoice" ? /^FT / : /^RC /);
    expect(document!.sdiStatus).toBe(expected.document === "invoice" ? "pending" : "not_required");

    if (expected.fatturapa) {
      const xml = document!.fatturapaXml;
      expect(xml, "FatturaPA-XML muss vorhanden sein").toBeTruthy();
      expect(document!.fatturapaFilename).toMatch(/^IT12345678903_[0-9A-Za-z]{1,5}\.xml$/);
      expect(xml).toContain("<TipoDocumento>TD01</TipoDocumento>");
      expect(xml).toContain("<CodiceDestinatario>ABC1234</CodiceDestinatario>");
      expect(xml).toContain("<IdCodice>01234567897</IdCodice>");
      // Summen des XML stimmen mit der Bestellung ueberein.
      expect(xmlAmounts(xml!, "ImportoTotaleDocumento")).toEqual([order.totalCents]);
      const imponibile = sum(xmlAmounts(xml!, "ImponibileImporto"));
      const imposta = sum(xmlAmounts(xml!, "Imposta"));
      expect(imposta).toBe(order.taxCents);
      expect(imponibile + imposta).toBe(order.totalCents);
      expect(sum(xmlAmounts(xml!, "PrezzoTotale"))).toBe(imponibile);
    }

    // Gebuehr der Zahlung ist nachgeladen und verbucht.
    const [payment] = await paymentsOf(world, placed.orderId);
    expect(payment).toMatchObject({ feeCents: 87, method: "card" });
    expect((await ledgerOf(world, placed.orderId, "stripe_fee")).map((e) => e.amountCents)).toEqual([-87]);

    // Lieferantenbestellung je Lieferant, per E-Mail uebermittelt, Wareneinsatz verbucht.
    const pos = await purchaseOrdersOf(world, placed.orderId);
    expect(pos).toHaveLength(1);
    expect(pos[0]).toMatchObject({ status: "sent", sentVia: "email", supplierId, costCents: 2100, number: expect.stringMatching(/^PO-\d{4}-000001$/) });
    expect((await ledgerOf(world, placed.orderId, "supplier_cost")).map((e) => e.amountCents)).toEqual([-2100]);

    // Mails: Bestaetigung an den Kunden, Bestellung (mit CSV) an den Lieferanten, Rechnung nur bei type invoice.
    const mails = await mailsOf(world);
    expect(mails.every((m) => m.status === "sent")).toBe(true);
    expect(mails.filter((m) => m.template === "order_confirmation").map((m) => m.to)).toEqual(["cliente@example.com"]);
    expect(mails.filter((m) => m.template === "supplier_purchase_order").map((m) => m.to)).toEqual(["ordini@alfa.example"]);
    expect(mails.filter((m) => m.template === "invoice_available")).toHaveLength(expected.document === "invoice" ? 1 : 0);
    expect(mails.filter((m) => m.template === "admin_alert")).toHaveLength(0);
    const supplierMail = smtp.sent.find((m) => m.to === "ordini@alfa.example");
    expect(supplierMail?.attachments.map((a) => a.filename)).toEqual([`${pos[0]!.number}.csv`]);

    // Der Warenkorb der Bestellung ist geleert (auch fuer Gaeste, ueber orders.cart_id).
    const { getCart } = await import("@/server/checkout");
    expect((await getCart(cartToken, "it"))?.lines ?? []).toHaveLength(0);

    /* ---------------- Versand ---------------- */
    await recordShipment({ purchaseOrderId: pos[0]!.id, carrier: "DHL", trackingNumber: "JD0123456789" });
    await drainJobs(world);
    order = await orderRow(world, placed.orderId);
    expect(order.status).toBe("shipped");
    expect(order.shippedAt).toBeInstanceOf(Date);
    expect((await purchaseOrdersOf(world, placed.orderId))[0]!.status).toBe("shipped");
    expect((await mailsOf(world, "order_shipped")).map((m) => [m.to, m.status])).toEqual([["cliente@example.com", "sent"]]);
    const view = await getOrderByAccessToken(placed.orderNumber, placed.accessToken);
    expect(view?.shipments).toHaveLength(1);
    expect(view?.shipments[0]).toMatchObject({ carrier: "DHL", trackingNumber: "JD0123456789" });

    /* ---------------- Teilerstattung ---------------- */
    const partial = await refundOrder({ orderId: placed.orderId, amountCents: 1000, reason: "requested_by_customer" });
    // Vor dem Webhook ist nichts abgeschlossen.
    expect((await orderRow(world, placed.orderId)).refundedCents).toBe(0);
    const stripeRefund = world.stripe.refundList[0]!;
    expect(stripeRefund.metadata.refundId).toBe(partial.refundId);
    const refundEvent = world.stripe.event("refund.updated", world.stripe.settleRefund(stripeRefund.id));
    expect(await handleWebhook(refundEvent.body, refundEvent.signature)).toEqual({ handled: true, type: "refund.updated" });
    await drainJobs(world);

    order = await orderRow(world, placed.orderId);
    expect(order).toMatchObject({ status: "partially_refunded", refundedCents: 1000 });
    let credits = (await documentsOf(world, placed.orderId)).filter((d) => d.type === "credit_note");
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({ totalCents: -1000, relatedInvoiceId: document!.id, refundId: partial.refundId, number: 1 });
    expect(credits[0]!.fullNumber).toMatch(/^NC /);
    expect(credits[0]!.netCents + credits[0]!.taxCents).toBe(-1000);
    expect(sum((await ledgerOf(world, placed.orderId, "refund")).map((e) => e.amountCents))).toBe(-1000);
    expect((await paymentsOf(world, placed.orderId))[0]!.status).toBe("partially_refunded");
    expect(await mailsOf(world, "order_refunded")).toHaveLength(1);

    /* ---------------- Vollerstattung des Rests (Event charge.refunded) ---------------- */
    const rest = order.totalCents - 1000;
    const full = await refundOrder({ orderId: placed.orderId, amountCents: rest });
    await expect(refundOrder({ orderId: placed.orderId, amountCents: 1 })).rejects.toMatchObject({ code: "refund_exceeds_paid" });
    world.stripe.settleRefund(world.stripe.refundList[1]!.id);
    const chargeEvent = world.stripe.event("charge.refunded", world.stripe.chargeObject(paid.paymentIntentId));
    expect(await handleWebhook(chargeEvent.body, chargeEvent.signature)).toEqual({ handled: true, type: "charge.refunded" });
    await drainJobs(world);

    order = await orderRow(world, placed.orderId);
    expect(order).toMatchObject({ status: "refunded", refundedCents: order.totalCents });
    expect((await refundsOf(world, placed.orderId)).map((r) => [r.id, r.status, r.amountCents])).toEqual([
      [partial.refundId, "succeeded", 1000],
      [full.refundId, "succeeded", rest],
    ]);
    credits = (await documentsOf(world, placed.orderId)).filter((d) => d.type === "credit_note");
    expect(credits.map((c) => c.totalCents)).toEqual([-1000, -rest]);
    expect(credits.map((c) => c.number)).toEqual([1, 2]);
    // Gutschriften heben das Verkaufsdokument exakt auf: brutto, netto und Steuer.
    expect(sum(credits.map((c) => c.totalCents)) + document!.totalCents).toBe(0);
    expect(sum(credits.map((c) => c.taxCents)) + document!.taxCents).toBe(0);
    expect(sum(credits.map((c) => c.netCents)) + document!.netCents).toBe(0);
    const refundEntries = await ledgerOf(world, placed.orderId, "refund");
    expect(sum(refundEntries.map((e) => e.amountCents)) + order.totalCents).toBe(0);
    expect(sum(refundEntries.map((e) => e.vatCents)) + order.taxCents).toBe(0);
    expect((await paymentsOf(world, placed.orderId))[0]!.status).toBe("refunded");
    expect(await mailsOf(world, "order_refunded")).toHaveLength(2);
    if (expected.fatturapa) {
      for (const credit of credits) {
        expect(credit.fatturapaXml).toContain("<TipoDocumento>TD04</TipoDocumento>");
        expect(xmlAmounts(credit.fatturapaXml!, "ImportoTotaleDocumento")).toEqual([-credit.totalCents]);
      }
    }

    // Versendete Ware: der Bestand bleibt reduziert, kein Hinweis an den Betreiber noetig.
    expect(await stockOf(world, product.variantId)).toBe(4);
    expect(await mailsOf(world, "admin_alert")).toHaveLength(0);
    expect((await mailsOf(world)).some((m) => m.to === SUPPORT_EMAIL)).toBe(false);
  });
});
