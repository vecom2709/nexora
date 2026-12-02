import { ALERT_KINDS } from "./alerts";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, createTestDb } from "@/db/testing";
import type { Db } from "@/db";
import { emailLog, orders, purchaseOrderItems, purchaseOrders, orderItems, products, productReviews, suppliers, users } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import type { EmailMessage, EmailTemplate, OrderView } from "@/server/contracts";
import { updateSettings } from "@/server/settings";

const mocks = vi.hoisted(() => ({
  getOrderById: vi.fn(),
  renderInvoicePdf: vi.fn(),
  buildPurchaseOrderCsv: vi.fn(),
  sendMail: vi.fn(),
  createTransport: vi.fn(),
  renderServiceNotification: vi.fn(),
}));

vi.mock("@/server/orders", () => ({ getOrderById: mocks.getOrderById }));
vi.mock("@/server/service", () => ({ renderServiceNotification: mocks.renderServiceNotification }));
vi.mock("@/server/accounting", () => ({ renderInvoicePdf: mocks.renderInvoicePdf }));
vi.mock("@/server/suppliers", () => ({ buildPurchaseOrderCsv: mocks.buildPurchaseOrderCsv }));
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.createTransport } }));

import { renderEmail, sendEmail } from "./index";
import { MESSAGES } from "./i18n";
import { escapeHtml, safeHttpUrl } from "./layout";

let db: Db;
let orderId: string;
let itSupplierPo: string;
let deSupplierPo: string;
let reviewOrderId: string;
let reviewItemId: string;
let guestDeliveredOrderId: string;
const invoiceId = randomUUID();
const EVIL = `<script>alert("x")</script>`;

const address = { name: `Anna ${EVIL}`, company: "Rossi & Figli", line1: "Via Roma 1", postalCode: "20100", city: "Milano", province: "MI", country: "IT", phone: "+39 02 1234" };

function orderView(overrides: Partial<OrderView> = {}): OrderView {
  return {
    id: orderId,
    number: "O-2026-000042",
    status: "paid",
    email: "anna@example.com",
    locale: "it",
    createdAt: new Date("2026-03-05T10:00:00Z"),
    paidAt: new Date("2026-03-05T10:05:00Z"),
    customerType: "b2c",
    billingAddress: address,
    shippingAddress: { ...address, country: "DE", province: null },
    shippingMethodName: "Standard",
    itemsNetCents: 10000,
    shippingNetCents: 500,
    discountNetCents: 1000,
    taxCents: 1805,
    totalCents: 11305,
    refundedCents: 2500,
    taxTreatment: "oss",
    taxBreakdown: [{ rateBp: 1900, netCents: 9500, vatCents: 1805, grossCents: 11305 }],
    items: [
      { id: randomUUID(), name: `Lampe ${EVIL}`, variantTitle: "Schwarz / M", sku: "LMP-1", quantity: 2, unitGrossCents: 5950, grossCents: 11900, vatRateBp: 1900 },
    ],
    shipments: [{ carrier: "DHL", trackingNumber: "JJD0001", trackingUrl: "https://track.example/JJD0001?a=1&b=2", shippedAt: new Date("2026-03-07T08:00:00Z") }],
    invoices: [{ id: invoiceId, fullNumber: "FT 2026/000012", type: "invoice" }],
    ...overrides,
  };
}

function messageFor(template: EmailTemplate, locale: Locale): EmailMessage {
  const base = { to: "anna@example.com", template, locale };
  switch (template) {
    case "order_confirmation":
      return { ...base, data: { orderId, accessToken: "tok en/+" } };
    case "order_shipped":
      return { ...base, data: { orderId, shipmentId: randomUUID() } };
    case "order_refunded":
      return { ...base, data: { orderId, refundId: randomUUID(), amountCents: 1234 } };
    case "order_cancelled":
      return { ...base, data: { orderId, reason: "timeout" } };
    case "invoice_available":
      return { ...base, data: { orderId, invoiceId } };
    case "password_reset":
      return { ...base, data: { url: "https://shop.example/it/account/reset?token=abc&x=1", expiresInMinutes: 60 } };
    case "email_verify":
      return { ...base, data: { url: "https://shop.example/it/account/verify?token=abc" } };
    case "supplier_purchase_order":
      return { ...base, to: "orders@supplier.example", data: { purchaseOrderId: deSupplierPo } };
    case "admin_alert":
      return { ...base, data: { subject: `Problem ${EVIL}`, message: `Zeile 1\n${EVIL}` } };
    case "service_notification":
      return { ...base, data: { kind: "ticket_reply", ticketId: randomUUID() } };
    case "review_request":
      return { ...base, data: { orderId: reviewOrderId } };
    case "marketing_confirm":
      return {
        ...base,
        data: {
          subject: `Bestaetigen ${EVIL}`,
          heading: `Anmeldung ${EVIL}`,
          paragraphs: [`Absatz ${EVIL}`],
          button: { label: "Bestaetigen", url: "https://shop.example/it/newsletter/confirm?token=abc&x=1" },
          notes: [`Hinweis ${EVIL}`],
        },
      };
    case "marketing_abandoned_cart":
      return {
        ...base,
        data: {
          subject: `Warenkorb ${EVIL}`,
          heading: `Warenkorb ${EVIL}`,
          paragraphs: ["Noch da"],
          list: { title: "Artikel", items: [`2 × Lampe ${EVIL}`] },
          button: { label: "Zum Warenkorb", url: "https://shop.example/it/cart" },
          unsubscribe: { label: "Abmelden", hint: "Keine Erinnerungen mehr?", url: "https://shop.example/it/unsubscribe?token=t1" },
        },
        headers: { "List-Unsubscribe": "<https://shop.example/it/unsubscribe/one-click?token=t1>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      };
    case "staff_invite":
      return { ...base, data: { url: "https://shop.example/admin/reset?token=abc&x=1", name: `Mario ${EVIL}`, role: "support", expiresInMinutes: 1440 } };
  }
}

const ALL_TEMPLATES: EmailTemplate[] = [
  "order_confirmation",
  "order_shipped",
  "order_refunded",
  "order_cancelled",
  "invoice_available",
  "password_reset",
  "email_verify",
  "supplier_purchase_order",
  "admin_alert",
  "service_notification",
  "review_request",
  "marketing_confirm",
  "marketing_abandoned_cart",
  "staff_invite",
];

async function logs() {
  return db.select().from(emailLog).orderBy(emailLog.createdAt);
}

const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "APP_URL"] as const;

beforeAll(async () => {
  db = await createTestDb();
  await updateSettings({
    shop: { name: "Bottega <Uno> & Co", supportEmail: "support@bottega.example", defaultLocale: "it" },
    company: {
      legalName: "Bottega Uno di Mario Rossi",
      vatNumber: "01234567890",
      codiceFiscale: "RSSMRA80A01F205X",
      email: "info@bottega.example",
      pec: "bottega@pec.example",
      reaNumber: "MI-1234567",
      address: { line1: "Via Dante 5", postalCode: "20121", city: "Milano", province: "MI", country: "IT" },
    },
    legal: { withdrawalDays: 30 },
  });

  const addr = { name: "Anna", line1: "Via Roma 1", postalCode: "20100", city: "Milano", country: "IT" };
  const [order] = await db
    .insert(orders)
    .values({
      number: "O-2026-000042",
      email: "anna@example.com",
      billingAddress: addr,
      shippingAddress: addr,
      itemsNetCents: 10000,
      totalCents: 11305,
      taxCountry: "DE",
      taxRegime: "ordinario",
      taxTreatment: "oss",
      accessTokenHash: "hash",
      termsAcceptedAt: new Date(),
    })
    .returning({ id: orders.id });
  orderId = order!.id;
  const [item] = await db
    .insert(orderItems)
    .values({ orderId, sku: "LMP-1", name: "Lampe", quantity: 2, unitNetCents: 5000, unitGrossCents: 5950, vatRateBp: 1900, netCents: 10000, vatCents: 1900, grossCents: 11900 })
    .returning({ id: orderItems.id });

  const createPo = async (code: string, country: string | null, number: string) => {
    const [supplier] = await db.insert(suppliers).values({ code, name: `Fornitore ${code}`, country, orderEmail: "orders@supplier.example" }).returning({ id: suppliers.id });
    const [po] = await db.insert(purchaseOrders).values({ number, supplierId: supplier!.id, orderId }).returning({ id: purchaseOrders.id });
    await db.insert(purchaseOrderItems).values({ purchaseOrderId: po!.id, orderItemId: item!.id, supplierSku: `SUP-${EVIL}`, name: "Lampada", quantity: 2, unitCostCents: 2150 });
    return po!.id;
  };
  itSupplierPo = await createPo("IT1", "IT", "PO-2026-000001");
  deSupplierPo = await createPo("DE1", "DE", "PO-2026-000002");

  // Zugestellte Bestellung mit Kundenkonto fuer review_request (eine Position verweist auf ein Produkt).
  const [user] = await db.insert(users).values({ email: "kundin@example.com" }).returning({ id: users.id });
  const [product] = await db.insert(products).values({ slug: "lampada-blu" }).returning({ id: products.id });
  const createDelivered = async (number: string, userId: string | null) => {
    const [row] = await db
      .insert(orders)
      .values({
        number,
        email: "kundin@example.com",
        userId,
        status: "delivered",
        deliveredAt: new Date("2026-03-10T10:00:00Z"),
        billingAddress: addr,
        shippingAddress: { ...addr, name: `Anna ${EVIL}` },
        itemsNetCents: 10000,
        totalCents: 11305,
        taxCountry: "IT",
        taxRegime: "ordinario",
        taxTreatment: "domestic",
        accessTokenHash: `hash-${number}`,
        termsAcceptedAt: new Date(),
      })
      .returning({ id: orders.id });
    const [line] = await db
      .insert(orderItems)
      .values({
        orderId: row!.id,
        productId: product!.id,
        sku: "LMP-2",
        name: `Lampada ${EVIL}`,
        variantTitle: "Blu",
        quantity: 1,
        unitNetCents: 5000,
        unitGrossCents: 6100,
        vatRateBp: 2200,
        netCents: 5000,
        vatCents: 1100,
        grossCents: 6100,
      })
      .returning({ id: orderItems.id });
    return { orderId: row!.id, itemId: line!.id };
  };
  const reviewOrder = await createDelivered("O-2026-000050", user!.id);
  reviewOrderId = reviewOrder.orderId;
  reviewItemId = reviewOrder.itemId;
  guestDeliveredOrderId = (await createDelivered("O-2026-000051", null)).orderId;
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.getOrderById.mockImplementation(async (id: string) => (id === orderId ? orderView() : null));
  mocks.renderInvoicePdf.mockResolvedValue({ filename: "FT-2026-000012.pdf", bytes: new Uint8Array([37, 80, 68, 70]) });
  mocks.buildPurchaseOrderCsv.mockResolvedValue({ filename: "PO-2026-000002.csv", content: "sku;qty\nSUP-1;2\n" });
  mocks.renderServiceNotification.mockImplementation(async (_data: Record<string, unknown>, ctx: { locale: Locale }) => ({
    locale: ctx.locale,
    subject: `Ticket T-1 ${EVIL}`,
    preheader: "Ticket",
    blocks: [
      { kind: "heading", text: `Antwort ${EVIL}` },
      { kind: "button", label: "Ticket", url: "https://shop.example/it/account/support/1" },
    ],
    attachments: [],
  }));
  mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });
  mocks.sendMail.mockResolvedValue({ messageId: "<1@test>" });
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.APP_URL = "https://shop.example";
  await db.delete(emailLog);
});

describe("Rendern", () => {
  for (const template of ALL_TEMPLATES) {
    for (const locale of SUPPORTED_LOCALES) {
      it(`${template} / ${locale}: vollstaendig und escaped`, async () => {
        const mail = await renderEmail(messageFor(template, locale));

        expect(mail.subject.trim().length).toBeGreaterThan(5);
        expect(mail.subject).not.toMatch(/[\r\n]/);
        for (const part of [mail.subject, mail.text, mail.html]) {
          expect(part).not.toMatch(/undefined|\[object Object\]|NaN|\bnull\b/);
        }
        // Dynamische Werte duerfen nie als Markup im HTML landen.
        expect(mail.html).not.toContain("<script>");
        expect(mail.html).not.toContain("Bottega <Uno>");
        expect(mail.html).toContain("Bottega &lt;Uno&gt; &amp; Co");
        expect(mail.html).toContain(`<html lang="${mail.locale}">`);
        // Impressumsfuss in beiden Fassungen.
        for (const part of [mail.text, mail.html]) {
          expect(part).toContain("Bottega Uno di Mario Rossi");
          expect(part).toContain("IT01234567890");
          expect(part).toContain("Via Dante 5");
        }
        expect(mail.text).not.toContain("&amp;");
        expect(mail.text).not.toContain("&lt;");
      });
    }
  }

  it("alle Sprachen besitzen dieselben Textschluessel", () => {
    const shape = (value: unknown, path = ""): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, v]) => shape(v, `${path}.${key}`))
        : [`${path}:${typeof value}`];
    const reference = shape(MESSAGES.it).sort();
    expect(reference.length).toBeGreaterThan(60);
    for (const locale of SUPPORTED_LOCALES) expect(shape(MESSAGES[locale]).sort()).toEqual(reference);
  });

  it("order_confirmation enthaelt Positionen, Summen, Steuerhinweis, Adresse, Link und Widerrufsfrist", async () => {
    const mail = await renderEmail(messageFor("order_confirmation", "de"));
    expect(mail.subject).toBe("Bestellbestätigung O-2026-000042 – Bottega <Uno> & Co");
    expect(mail.html).toContain(escapeHtml(`Lampe ${EVIL}`));
    expect(mail.text).toContain(`Lampe ${EVIL}`);
    expect(mail.text).toContain("Art.-Nr. LMP-1");
    for (const cents of [11900, 10000, 500, -1000, 1805, 11305]) {
      expect(mail.text).toContain(formatMoney(cents, "de"));
      expect(mail.html).toContain(escapeHtml(formatMoney(cents, "de")));
    }
    expect(mail.text).toMatch(/USt\. 19\s?%/);
    expect(mail.text).toContain("Umsatzsteuer des Bestimmungslandes (Deutschland)");
    expect(mail.text).toContain("Via Roma 1");
    expect(mail.text).toContain("20100 Milano");
    expect(mail.text).toContain("Deutschland");
    expect(mail.text).toContain("innerhalb von 30 Tagen");

    const link = "https://shop.example/de/order/O-2026-000042?token=tok%20en%2F%2B";
    expect(mail.text).toContain(link);
    expect(mail.html).toContain(`href="${link}"`);
  });

  it("order_confirmation laesst den Link ohne Token weg", async () => {
    const mail = await renderEmail({ to: "anna@example.com", template: "order_confirmation", locale: "de", data: { orderId } });
    expect(mail.text).not.toContain("/order/");
    expect(mail.html).not.toContain("/order/");
    expect(mail.text).not.toContain("Bestellung ansehen");
  });

  it("order_confirmation nennt je steuerlicher Behandlung den passenden Hinweis", async () => {
    const expectations: Record<string, string> = {
      domestic: "IVA italiana",
      oss: "regime OSS",
      reverse_charge: "art. 41 D.L. 331/1993",
      forfettario_no_vat: "L. 190/2014",
      forfettario_oss: "Venditore in regime forfettario",
    };
    for (const [taxTreatment, fragment] of Object.entries(expectations)) {
      mocks.getOrderById.mockResolvedValue(orderView({ taxTreatment }));
      const mail = await renderEmail(messageFor("order_confirmation", "it"));
      expect(mail.text).toContain(fragment);
    }
  });

  it("order_confirmation: ohne Steuer keine Netto-Beschriftung, B2B ohne Widerrufshinweis", async () => {
    mocks.getOrderById.mockResolvedValue(
      orderView({ taxTreatment: "reverse_charge", customerType: "b2b", taxCents: 0, taxBreakdown: [{ rateBp: 0, netCents: 9500, vatCents: 0, grossCents: 9500 }], totalCents: 9500 }),
    );
    const mail = await renderEmail(messageFor("order_confirmation", "de"));
    expect(mail.text).toContain("Zwischensumme:");
    expect(mail.text).not.toContain("(netto)");
    expect(mail.text).not.toContain("USt. ");
    expect(mail.text).not.toContain("Widerrufsrecht");
    expect(mail.text).toContain("Reverse Charge");
  });

  it("order_shipped zeigt Sendungsdaten und nur sichere Tracking-Links", async () => {
    const mail = await renderEmail(messageFor("order_shipped", "en"));
    expect(mail.subject).toBe("Your order O-2026-000042 has been shipped");
    expect(mail.text).toContain("Carrier: DHL");
    expect(mail.text).toContain("Tracking number: JJD0001");
    expect(mail.html).toContain(`href="https://track.example/JJD0001?a=1&amp;b=2"`);

    mocks.getOrderById.mockResolvedValue(
      orderView({ shipments: [{ carrier: null, trackingNumber: null, trackingUrl: "javascript:alert(1)", shippedAt: new Date() }] }),
    );
    const unsafe = await renderEmail(messageFor("order_shipped", "en"));
    expect(unsafe.html).not.toContain("javascript:");
    expect(unsafe.text).toContain("No tracking number is available");
  });

  it("order_refunded nennt den Erstattungsbetrag in der Mailsprache", async () => {
    const mail = await renderEmail(messageFor("order_refunded", "fr"));
    expect(mail.text).toContain(formatMoney(1234, "fr"));
    const total = await renderEmail({ to: "anna@example.com", template: "order_refunded", locale: "fr", data: { orderId } });
    expect(total.text).toContain(formatMoney(2500, "fr"));
  });

  it("order_cancelled sichert 'nichts abgebucht' nur bei unbezahlten Bestellungen zu", async () => {
    mocks.getOrderById.mockResolvedValue(orderView({ status: "cancelled", paidAt: null }));
    const unpaid = await renderEmail(messageFor("order_cancelled", "de"));
    expect(unpaid.text).toContain("keine Zahlung bei uns eingegangen");
    expect(unpaid.text).toContain("kein Betrag abgebucht");

    mocks.getOrderById.mockResolvedValue(orderView({ status: "cancelled" }));
    const paid = await renderEmail({ to: "anna@example.com", template: "order_cancelled", locale: "de", data: { orderId, reason: "admin" } });
    expect(paid.text).not.toContain("kein Betrag abgebucht");
    expect(paid.text).not.toContain("keine Zahlung");
  });

  it("invoice_available haengt das PDF an", async () => {
    const mail = await renderEmail(messageFor("invoice_available", "es"));
    expect(mocks.renderInvoicePdf).toHaveBeenCalledWith(invoiceId);
    expect(mail.subject).toBe("Tu factura FT 2026/000012");
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatchObject({ filename: "FT-2026-000012.pdf", contentType: "application/pdf" });
    expect([...mail.attachments[0]!.content]).toEqual([37, 80, 68, 70]);
    // Rechnungsanschrift in Italien -> Hinweis auf die elektronische Rechnung.
    expect(mail.text).toContain("Sistema di Interscambio");
  });

  it("password_reset / email_verify verwenden den Link aus data.url und lehnen unsichere Adressen ab", async () => {
    const reset = await renderEmail(messageFor("password_reset", "de"));
    expect(reset.text).toContain("https://shop.example/it/account/reset?token=abc&x=1");
    expect(reset.html).toContain(`href="https://shop.example/it/account/reset?token=abc&amp;x=1"`);
    expect(reset.text).toContain("60 Minuten");

    for (const url of ["javascript:alert(1)", "data:text/html,x", "/relativ", ""]) {
      await expect(renderEmail({ to: "a@example.com", template: "email_verify", locale: "de", data: { url } })).rejects.toMatchObject({
        code: "email_data_invalid",
      });
    }
  });

  it("supplier_purchase_order: Englisch, bei italienischem Lieferanten Italienisch, mit CSV-Anhang", async () => {
    const en = await renderEmail(messageFor("supplier_purchase_order", "de"));
    expect(en.locale).toBe("en");
    expect(en.to).toBe("orders@supplier.example");
    expect(en.subject).toBe("Purchase order PO-2026-000002 – Bottega Uno di Mario Rossi");
    expect(mocks.buildPurchaseOrderCsv).toHaveBeenCalledWith(deSupplierPo);
    expect(en.attachments[0]).toMatchObject({ filename: "PO-2026-000002.csv", contentType: "text/csv; charset=utf-8" });
    expect(en.attachments[0]!.content.toString("utf8")).toBe("sku;qty\nSUP-1;2\n");
    expect(en.text).toContain(`SUP-${EVIL}`);
    expect(en.text).toContain(formatMoney(2150, "en"));
    expect(en.text).toContain(formatMoney(4300, "en"));
    expect(en.text).toContain("Ship to:");
    expect(en.text).toContain("Phone +39 02 1234");

    // Reiner CSV-Text als Rueckgabe wird ebenfalls akzeptiert; Dateiname aus der PO-Nummer.
    mocks.buildPurchaseOrderCsv.mockResolvedValue("a;b\n");
    const it = await renderEmail({ to: "orders@supplier.example", template: "supplier_purchase_order", locale: "de", data: { purchaseOrderId: itSupplierPo } });
    expect(it.locale).toBe("it");
    expect(it.subject).toContain("Ordine d'acquisto PO-2026-000001");
    expect(it.attachments[0]!.filename).toBe("PO-2026-000001.csv");

    await expect(
      renderEmail({ to: "orders@supplier.example", template: "supplier_purchase_order", locale: "en", data: { purchaseOrderId: randomUUID() } }),
    ).rejects.toMatchObject({ code: "purchase_order_not_found" });
  });

  it("admin_alert geht an die Support-Adresse und stellt strukturierte Daten dar", async () => {
    const mail = await renderEmail({
      to: "irgendwer@example.com",
      template: "admin_alert",
      locale: "de",
      data: { kind: "payment_amount_mismatch", orderNumber: "O-2026-000042", expectedCents: 2000, nested: { a: EVIL } },
    });
    expect(mail.to).toBe("support@bottega.example");
    expect(mail.subject).toBe("[Bottega <Uno> & Co] Hinweis: Gezahlter Betrag weicht vom Bestellwert ab (O-2026-000042)");
    expect(mail.text).toContain("Bestellung: O-2026-000042");
    expect(mail.text).toMatch(/Bestellwert: 20,00\s€/);
    expect(mail.text).toContain("Stripe-Dashboard");
    expect(mail.html).not.toContain("<script>");
  });

  it("admin_alert stellt jede von den Modulen gesendete Art in allen Sprachen lesbar dar", async () => {
    for (const kind of ALERT_KINDS) {
      for (const locale of ["it", "de", "en", "fr", "es"] as const) {
        const mail = await renderEmail({
          to: "x@example.com",
          template: "admin_alert",
          locale,
          data: { kind, orderNumber: "O-2026-000001", amountCents: 1234, items: [{ sku: "A-1", name: "Lampe", variantTitle: "", quantity: 2 }] },
        });
        // Kein roher Bezeichner als Betreff, Betrag formatiert, Positionen lesbar.
        expect(mail.subject, `${kind}/${locale}`).not.toContain(kind);
        expect(mail.subject).toContain("O-2026-000001");
        expect(mail.text).not.toContain("amountCents");
        expect(mail.text).toContain("2 x Lampe (A-1)");
      }
    }
  });

  it("admin_alert zeigt unbekannte Arten weiterhin mit ihren Daten", async () => {
    const mail = await renderEmail({ to: "x@example.com", template: "admin_alert", locale: "de", data: { kind: "etwas_neues", foo: "bar" } });
    expect(mail.subject).toContain("etwas_neues");
    expect(mail.text).toContain("foo: bar");
  });

  it("meldet fehlende Bestellungen und ungueltige Nachrichten mit stabilem Code", async () => {
    await expect(renderEmail({ to: "a@example.com", template: "order_confirmation", locale: "de", data: { orderId: randomUUID() } })).rejects.toMatchObject({
      code: "order_not_found",
    });
    await expect(renderEmail({ to: "a@example.com", template: "order_confirmation", locale: "de", data: {} })).rejects.toMatchObject({
      code: "email_data_invalid",
    });
    await expect(renderEmail({ to: "keine-adresse", template: "email_verify", locale: "de", data: { url: "https://x.example" } })).rejects.toMatchObject({
      code: "email_recipient_invalid",
    });
    await expect(renderEmail({ to: "a@example.com", template: "gibt_es_nicht" as never, locale: "de", data: {} })).rejects.toMatchObject({
      code: "email_message_invalid",
    });
    await expect(renderEmail({ to: "a@example.com", template: "email_verify", locale: "xx" as never, data: {} })).rejects.toMatchObject({
      code: "email_message_invalid",
    });
  });
});

describe("Layout-Hilfen", () => {
  it("escapeHtml maskiert alle kritischen Zeichen", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe("&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  });

  it("safeHttpUrl laesst nur http(s) zu", () => {
    expect(safeHttpUrl("https://a.example/x?y=1")).toBe("https://a.example/x?y=1");
    expect(safeHttpUrl("http://a.example")).toBe("http://a.example/");
    for (const bad of ["javascript:alert(1)", "mailto:a@b.c", "//a.example", "x", null, undefined, 5]) expect(safeHttpUrl(bad)).toBeNull();
  });
});

describe("sendEmail", () => {
  it("protokolliert ohne SMTP_HOST nur (logged_only) und wirft nicht", async () => {
    await sendEmail({ ...messageFor("order_confirmation", "de"), entity: "order", entityId: orderId });
    expect(mocks.createTransport).not.toHaveBeenCalled();
    const rows = await logs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      to: "anna@example.com",
      template: "order_confirmation",
      locale: "de",
      subject: "Bestellbestätigung O-2026-000042 – Bottega <Uno> & Co",
      status: "logged_only",
      error: null,
      entity: "order",
      entityId: orderId,
      sentAt: null,
    });
  });

  it("versendet per SMTP und protokolliert sent", async () => {
    process.env.SMTP_HOST = "smtp.example";
    process.env.SMTP_PORT = "465";
    process.env.SMTP_USER = "user";
    process.env.SMTP_PASSWORD = "pass";
    process.env.SMTP_FROM = "Bottega <noreply@bottega.example>";

    await sendEmail(messageFor("invoice_available", "it"));

    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.example", port: 465, secure: true, auth: { user: "user", pass: "pass" } }),
    );
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
    const mail = mocks.sendMail.mock.calls[0]![0] as Record<string, unknown>;
    expect(mail).toMatchObject({
      from: "Bottega <noreply@bottega.example>",
      to: "anna@example.com",
      replyTo: "support@bottega.example",
      subject: "La tua fattura FT 2026/000012",
    });
    expect(typeof mail.text).toBe("string");
    expect(String(mail.html)).toContain("<!DOCTYPE html>");
    expect(mail.attachments).toEqual([expect.objectContaining({ filename: "FT-2026-000012.pdf", contentType: "application/pdf" })]);

    const rows = await logs();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("sent");
    expect(rows[0]!.sentAt).toBeInstanceOf(Date);
  });

  it("verwendet company.email mit Shopnamen als Absender, wenn SMTP_FROM fehlt", async () => {
    process.env.SMTP_HOST = "smtp.example";
    await sendEmail(messageFor("email_verify", "en"));
    expect(mocks.createTransport).toHaveBeenCalledWith(expect.objectContaining({ port: 587, secure: false, auth: undefined }));
    expect(mocks.sendMail.mock.calls[0]![0]).toMatchObject({ from: { name: "Bottega <Uno> & Co", address: "info@bottega.example" } });
  });

  it("protokolliert failed und wirft, wenn der Versand scheitert", async () => {
    process.env.SMTP_HOST = "smtp.example";
    mocks.sendMail.mockRejectedValue(new Error("Connection refused " + "x".repeat(3000)));

    await expect(sendEmail(messageFor("email_verify", "de"))).rejects.toMatchObject({ code: "email_send_failed" });
    const rows = await logs();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("failed");
    expect(rows[0]!.error).toContain("Connection refused");
    expect(rows[0]!.error!.length).toBeLessThanOrEqual(2000);
    expect(rows[0]!.sentAt).toBeNull();
  });

  it("protokolliert auch Nachrichten, die sich nicht rendern lassen", async () => {
    const missing = randomUUID();
    await expect(sendEmail({ to: "a@example.com", template: "order_shipped", locale: "de", data: { orderId: missing } })).rejects.toMatchObject({
      code: "order_not_found",
    });
    const rows = await logs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ to: "a@example.com", template: "order_shipped", status: "failed", subject: "(order_shipped)" });
    expect(rows[0]!.error).toContain("order_not_found");
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("protokolliert Lieferantenmails mit der tatsaechlich verwendeten Sprache", async () => {
    await sendEmail(messageFor("supplier_purchase_order", "de"));
    expect((await logs())[0]).toMatchObject({ to: "orders@supplier.example", locale: "en", status: "logged_only" });
  });
});

describe("NEXORA-Vorlagen", () => {
  it("review_request verlinkt jede noch nicht bewertete Position auf die Bewertungsseite", async () => {
    const mail = await renderEmail(messageFor("review_request", "de"));
    expect(mail.subject).toBe("Wie zufrieden sind Sie mit Ihrer Bestellung O-2026-000050? – Bottega <Uno> & Co");
    expect(mail.text).toContain(`https://shop.example/de/product/lampada-blu/review?item=${reviewItemId}`);
    expect(mail.text).toContain(`Bewerten: Lampada ${EVIL} (Blu)`);
    expect(mail.html).not.toContain("<script>");

    // Bereits bewertete Positionen fallen weg; ohne bewertbare Position wird nicht gerendert.
    const [review] = await db
      .insert(productReviews)
      .values({ orderItemId: reviewItemId, productId: (await db.select({ id: products.id }).from(products))[0]!.id, rating: 5, locale: "de" })
      .returning({ id: productReviews.id });
    try {
      await expect(renderEmail(messageFor("review_request", "de"))).rejects.toMatchObject({ code: "email_data_invalid" });
    } finally {
      await db.delete(productReviews).where(eq(productReviews.id, review!.id));
    }
  });

  it("review_request gilt nur fuer Bestellungen mit Kundenkonto", async () => {
    await expect(renderEmail({ to: "kundin@example.com", template: "review_request", locale: "it", data: { orderId: guestDeliveredOrderId } })).rejects.toMatchObject({
      code: "email_data_invalid",
    });
  });

  it("Marketing: Abmeldelink im Text, Kopfzeilen an SMTP; Werbung ohne Abmeldelink wird abgelehnt", async () => {
    process.env.SMTP_HOST = "smtp.example";
    await sendEmail(messageFor("marketing_abandoned_cart", "it"));
    const sent = mocks.sendMail.mock.calls[0]![0] as { text: string; html: string; headers: Record<string, string> };
    expect(sent.headers).toEqual({
      "List-Unsubscribe": "<https://shop.example/it/unsubscribe/one-click?token=t1>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(sent.text).toContain("Abmelden: https://shop.example/it/unsubscribe?token=t1");
    expect(sent.text).toContain(`2 × Lampe ${EVIL}`);
    expect(sent.html).toContain('href="https://shop.example/it/unsubscribe?token=t1"');
    expect((await logs())[0]).toMatchObject({ template: "marketing_abandoned_cart", status: "sent" });

    const withoutUnsubscribe = messageFor("marketing_abandoned_cart", "it");
    delete (withoutUnsubscribe.data as { unsubscribe?: unknown }).unsubscribe;
    await expect(renderEmail(withoutUnsubscribe)).rejects.toMatchObject({ code: "email_data_invalid" });
  });

  it("nur erlaubte Kopfzeilen ohne Zeilenumbruch", async () => {
    const injected = { ...messageFor("marketing_confirm", "it"), headers: { "List-Unsubscribe": "<https://a.example>\r\nBcc: x@example.com" } };
    await expect(renderEmail(injected)).rejects.toMatchObject({ code: "email_message_invalid" });
    const unknown = { ...messageFor("marketing_confirm", "it"), headers: { Bcc: "x@example.com" } } as unknown as EmailMessage;
    await expect(renderEmail(unknown)).rejects.toMatchObject({ code: "email_message_invalid" });
    process.env.SMTP_HOST = "smtp.example";
    await sendEmail(messageFor("order_cancelled", "it"));
    expect((mocks.sendMail.mock.calls[0]![0] as { headers: Record<string, string> }).headers).toEqual({});
  });

  it("staff_invite: Link zum Festlegen des Passworts, nur http(s)", async () => {
    const mail = await renderEmail(messageFor("staff_invite", "it"));
    expect(mail.text).toContain("https://shop.example/admin/reset?token=abc&x=1");
    expect(mail.text).toContain("Ruolo: support");
    await expect(
      renderEmail({ to: "a@example.com", template: "staff_invite", locale: "it", data: { url: "javascript:alert(1)" } }),
    ).rejects.toMatchObject({ code: "email_data_invalid" });
  });

  it("service_notification nutzt den Renderer des Kundenservice", async () => {
    const mail = await renderEmail(messageFor("service_notification", "fr"));
    expect(mocks.renderServiceNotification).toHaveBeenCalledWith(expect.objectContaining({ kind: "ticket_reply" }), expect.objectContaining({ locale: "fr" }));
    expect(mail.subject).toBe(`Ticket T-1 ${EVIL}`);
  });

  it("admin_alert geht zuerst an notifications.emailAdmin", async () => {
    await updateSettings({ notifications: { emailAdmin: "alerts@bottega.example" } });
    try {
      const mail = await renderEmail({ to: "irgendwer@example.com", template: "admin_alert", locale: "de", data: { subject: "Test" } });
      expect(mail.to).toBe("alerts@bottega.example");
    } finally {
      await updateSettings({ notifications: { emailAdmin: "" } });
    }
  });
});
