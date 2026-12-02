import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  orderItems,
  orders as ordersTable,
  productReviews,
  products,
  purchaseOrderItems,
  purchaseOrders,
  suppliers as suppliersTable,
  type AddressSnapshot,
} from "@/db/schema";
import { countryName, type Locale } from "@/lib/countries";
import { formatMoney, formatRate } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import {
  DomainError,
  type AccountingModule,
  type EmailTemplate,
  type OrdersModule,
  type OrderView,
} from "@/server/contracts";
import type { ShopSettings } from "@/server/settings";
import { alertDetailLines, alertText, isAlertKind } from "./alerts";
import { messagesFor, type Messages } from "./i18n";
import { safeHttpUrl, type Block } from "./layout";

export type Attachment = { filename: string; content: Buffer; contentType: string };

export type RenderedTemplate = {
  /** Tatsaechlich verwendete Sprache (Lieferantenmails legen sie selbst fest). */
  locale: Locale;
  subject: string;
  preheader: string;
  blocks: Block[];
  attachments: Attachment[];
};

export type TemplateContext = {
  locale: Locale;
  settings: ShopSettings;
  appUrl: string;
};

type Renderer = (data: Record<string, unknown>, ctx: TemplateContext) => Promise<RenderedTemplate>;

/* ------------------------------------------------------------------ */
/* Zugriff auf andere Module (nur Vertragsfunktionen, spaet geladen)   */
/* ------------------------------------------------------------------ */

async function loadOrders(): Promise<Pick<OrdersModule, "getOrderById">> {
  return import("@/server/orders");
}
async function loadAccounting(): Promise<Pick<AccountingModule, "renderInvoicePdf">> {
  return import("@/server/accounting");
}

type CsvResult = string | Uint8Array | { filename?: string; content?: string | Uint8Array; csv?: string; bytes?: Uint8Array };
async function loadSuppliersCsv(): Promise<{ buildPurchaseOrderCsv: (purchaseOrderId: string) => CsvResult | Promise<CsvResult> }> {
  return import("@/server/suppliers");
}

/* ------------------------------------------------------------------ */
/* Hilfen                                                              */
/* ------------------------------------------------------------------ */

function parseData<S extends z.ZodType>(template: EmailTemplate, schema: S, data: Record<string, unknown>): z.infer<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new DomainError("email_data_invalid", `Ungueltige Daten fuer Template ${template}: ${parsed.error.message}`, { template });
  }
  return parsed.data;
}

async function requireOrder(orderId: string): Promise<OrderView> {
  const orders = await loadOrders();
  const order = await orders.getOrderById(orderId);
  if (!order) throw new DomainError("order_not_found", `Bestellung ${orderId} nicht gefunden.`, { orderId });
  return order;
}

function formatDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Europe/Rome" }).format(date);
}

function addressLines(address: AddressSnapshot, locale: Locale): string[] {
  const cityLine = [address.postalCode, address.city].filter(Boolean).join(" ") + (address.province ? ` (${address.province})` : "");
  return [address.name, address.company ?? "", address.line1, address.line2 ?? "", cityLine, countryName(address.country, locale)].filter(
    (line) => line.trim() !== "",
  );
}

function greeting(m: Messages, name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed ? m.common.greeting(trimmed) : m.common.greetingGeneric;
}

/** Anrede und erster Satz bilden einen Absatz ("Guten Tag Anna,\nwir haben ..."). */
function opening(m: Messages, name: string | null | undefined, sentence: string): Block {
  return { kind: "paragraph", text: `${greeting(m, name)}\n${sentence}` };
}

function closing(m: Messages, ctx: TemplateContext): Block[] {
  const blocks: Block[] = [];
  const contact = ctx.settings.shop.supportEmail || ctx.settings.company.email;
  if (contact) blocks.push({ kind: "note", text: m.common.questions(contact) });
  blocks.push({ kind: "paragraph", text: m.common.regards(ctx.settings.shop.name) });
  return blocks;
}

function orderFacts(m: Messages, order: OrderView, locale: Locale): Block {
  return {
    kind: "pairs",
    rows: [
      { label: m.order.orderNumber, value: order.number },
      { label: m.order.orderDate, value: formatDate(order.createdAt, locale) },
    ],
  };
}

function taxNote(m: Messages, order: OrderView, locale: Locale): string | null {
  const destination = countryName(order.shippingAddress.country, locale);
  switch (order.taxTreatment) {
    case "domestic":
      return m.order.taxDomestic;
    case "oss":
      return m.order.taxOss(destination);
    case "reverse_charge":
      return m.order.taxReverseCharge;
    case "forfettario_no_vat":
      return m.order.taxForfettarioNoVat;
    case "forfettario_oss":
      return m.order.taxForfettarioOss(destination);
    default:
      return null;
  }
}

function orderLink(ctx: TemplateContext, order: OrderView, accessToken: string | undefined): string | null {
  if (!accessToken) return null;
  const base = ctx.appUrl.replace(/\/+$/, "");
  return safeHttpUrl(`${base}/${ctx.locale}/order/${encodeURIComponent(order.number)}?token=${encodeURIComponent(accessToken)}`);
}

const uuid = z.string().uuid();
const orderDataSchema = z.object({ orderId: uuid, accessToken: z.string().min(1).max(500).optional() });

/* ------------------------------------------------------------------ */
/* Bestellung                                                          */
/* ------------------------------------------------------------------ */

const orderConfirmation: Renderer = async (data, ctx) => {
  const input = parseData("order_confirmation", orderDataSchema, data);
  const order = await requireOrder(input.orderId);
  const { locale } = ctx;
  const m = messagesFor(locale);
  const money = (cents: number) => formatMoney(cents, locale);
  const hasVat = order.taxCents !== 0;

  const itemRows = order.items.map((item) => [
    [item.name, item.variantTitle, `${m.order.sku} ${item.sku}`].filter((part) => part.trim() !== "").join("\n"),
    String(item.quantity),
    money(item.grossCents),
  ]);

  const totals: { label: string; value: string; strong?: boolean }[] = [
    { label: hasVat ? m.order.subtotalNet : m.order.subtotal, value: money(order.itemsNetCents) },
    { label: hasVat ? m.order.shippingNet : m.order.shipping, value: money(order.shippingNetCents) },
  ];
  if (order.discountNetCents !== 0) totals.push({ label: m.order.discount, value: money(-Math.abs(order.discountNetCents)) });
  const vatLines = order.taxBreakdown.filter((line) => line.vatCents !== 0);
  if (vatLines.length > 0) {
    for (const line of vatLines) totals.push({ label: m.order.vat(formatRate(line.rateBp, locale)), value: money(line.vatCents) });
  } else if (hasVat) {
    totals.push({ label: m.order.vat("").trim(), value: money(order.taxCents) });
  }
  totals.push({ label: m.order.total, value: money(order.totalCents), strong: true });

  const blocks: Block[] = [
    { kind: "heading", text: m.order.confirmationHeading },
    opening(m, order.shippingAddress.name || order.billingAddress.name, m.order.confirmationIntro(order.number)),
    orderFacts(m, order, locale),
    { kind: "table", header: [m.order.colItem, m.order.colQty, m.order.colPrice], rows: itemRows, numeric: [1, 2] },
    { kind: "pairs", rows: totals },
  ];
  const note = taxNote(m, order, locale);
  if (note) blocks.push({ kind: "note", text: note });
  blocks.push({ kind: "lines", title: m.order.shippingAddress, lines: addressLines(order.shippingAddress, locale) });
  if (order.shippingMethodName) blocks.push({ kind: "lines", title: m.order.shippingMethod, lines: [order.shippingMethodName] });
  const link = orderLink(ctx, order, input.accessToken);
  if (link) blocks.push({ kind: "button", label: m.order.viewOrder, url: link });
  // Das Widerrufsrecht steht nur Verbrauchern zu.
  if (order.customerType === "b2c") blocks.push({ kind: "note", text: m.order.withdrawal(ctx.settings.legal.withdrawalDays) });
  blocks.push(...closing(m, ctx));

  return {
    locale,
    subject: m.order.confirmationSubject(order.number, ctx.settings.shop.name),
    preheader: `${m.order.total}: ${money(order.totalCents)}`,
    blocks,
    attachments: [],
  };
};

const orderShipped: Renderer = async (data, ctx) => {
  const input = parseData("order_shipped", orderDataSchema, data);
  const order = await requireOrder(input.orderId);
  const { locale } = ctx;
  const m = messagesFor(locale);

  const blocks: Block[] = [
    { kind: "heading", text: m.order.shippedHeading },
    opening(m, order.shippingAddress.name || order.billingAddress.name, m.order.shippedIntro(order.number)),
  ];
  const shipments = [...order.shipments].sort((a, b) => b.shippedAt.getTime() - a.shippedAt.getTime());
  for (const shipment of shipments) {
    const rows = [{ label: m.order.shippedOn, value: formatDate(shipment.shippedAt, locale) }];
    if (shipment.carrier) rows.push({ label: m.order.carrier, value: shipment.carrier });
    if (shipment.trackingNumber) rows.push({ label: m.order.trackingNumber, value: shipment.trackingNumber });
    blocks.push({ kind: "pairs", rows });
    const trackingUrl = safeHttpUrl(shipment.trackingUrl);
    if (trackingUrl) blocks.push({ kind: "button", label: m.order.trackShipment, url: trackingUrl });
    else if (!shipment.trackingNumber) blocks.push({ kind: "note", text: m.order.shippedNoTracking });
  }
  blocks.push({ kind: "lines", title: m.order.shippingAddress, lines: addressLines(order.shippingAddress, locale) });
  const link = orderLink(ctx, order, input.accessToken);
  if (link) blocks.push({ kind: "button", label: m.order.viewOrder, url: link });
  blocks.push(...closing(m, ctx));

  return { locale, subject: m.order.shippedSubject(order.number), preheader: m.order.shippedHeading, blocks, attachments: [] };
};

const orderRefunded: Renderer = async (data, ctx) => {
  const input = parseData("order_refunded", orderDataSchema.extend({ amountCents: z.number().int().positive().optional() }), data);
  const order = await requireOrder(input.orderId);
  const { locale } = ctx;
  const m = messagesFor(locale);
  // Betrag dieser Erstattung, sonst die bisher insgesamt erstattete Summe.
  const amount = formatMoney(input.amountCents ?? order.refundedCents, locale);

  const blocks: Block[] = [
    { kind: "heading", text: m.order.refundedHeading },
    opening(m, order.billingAddress.name || order.shippingAddress.name, m.order.refundedBody(amount, order.number)),
    { kind: "paragraph", text: m.order.refundedTiming },
  ];
  const link = orderLink(ctx, order, input.accessToken);
  if (link) blocks.push({ kind: "button", label: m.order.viewOrder, url: link });
  blocks.push(...closing(m, ctx));

  return { locale, subject: m.order.refundedSubject(order.number), preheader: m.order.refundedBody(amount, order.number), blocks, attachments: [] };
};

const orderCancelled: Renderer = async (data, ctx) => {
  const input = parseData("order_cancelled", orderDataSchema.extend({ reason: z.string().max(200).optional() }), data);
  const order = await requireOrder(input.orderId);
  const { locale } = ctx;
  const m = messagesFor(locale);
  const unpaid = order.paidAt === null;

  const blocks: Block[] = [
    { kind: "heading", text: m.order.cancelledHeading },
    opening(m, order.billingAddress.name || order.shippingAddress.name, m.order.cancelledBody(order.number)),
  ];
  if (input.reason === "timeout") blocks.push({ kind: "paragraph", text: m.order.cancelledTimeout });
  // "Nichts abgebucht" nur zusichern, wenn tatsaechlich keine Zahlung vorliegt.
  if (unpaid) blocks.push({ kind: "paragraph", text: m.order.cancelledNoCharge });
  blocks.push(orderFacts(m, order, locale));
  blocks.push(...closing(m, ctx));

  return { locale, subject: m.order.cancelledSubject(order.number), preheader: m.order.cancelledBody(order.number), blocks, attachments: [] };
};

/* ------------------------------------------------------------------ */
/* Rechnung                                                            */
/* ------------------------------------------------------------------ */

const invoiceAvailable: Renderer = async (data, ctx) => {
  const input = parseData("invoice_available", z.object({ invoiceId: uuid, orderId: uuid.optional() }), data);
  const { locale } = ctx;
  const m = messagesFor(locale);

  const accounting = await loadAccounting();
  const pdf = await accounting.renderInvoicePdf(input.invoiceId);
  const order = input.orderId ? await requireOrder(input.orderId) : null;
  const documentNumber = order?.invoices.find((inv) => inv.id === input.invoiceId)?.fullNumber ?? pdf.filename.replace(/\.pdf$/i, "");

  const sentence = order ? m.invoice.bodyWithOrder(documentNumber, order.number) : m.invoice.body(documentNumber);
  const blocks: Block[] = [{ kind: "heading", text: m.invoice.heading }, opening(m, order?.billingAddress.name, sentence)];
  if (order?.billingAddress.country.toUpperCase() === "IT") blocks.push({ kind: "note", text: m.invoice.attached });
  blocks.push(...closing(m, ctx));

  return {
    locale,
    subject: m.invoice.subject(documentNumber),
    preheader: sentence,
    blocks,
    attachments: [{ filename: pdf.filename, content: Buffer.from(pdf.bytes), contentType: "application/pdf" }],
  };
};

/* ------------------------------------------------------------------ */
/* Konto                                                               */
/* ------------------------------------------------------------------ */

const linkDataSchema = z.object({
  url: z.string().min(1).max(2000),
  name: z.string().max(200).nullish(),
  expiresInMinutes: z.number().int().positive().max(100_000).optional(),
});

function linkTemplate(
  template: "password_reset" | "email_verify",
  pick: (m: Messages, shop: string) => { subject: string; heading: string; body: string; button: string; ignore: string },
): Renderer {
  return async (data, ctx) => {
    const input = parseData(template, linkDataSchema, data);
    const url = safeHttpUrl(input.url);
    if (!url) throw new DomainError("email_data_invalid", `Template ${template}: data.url ist keine http(s)-Adresse.`, { template });
    const { locale } = ctx;
    const m = messagesFor(locale);
    const text = pick(m, ctx.settings.shop.name);

    const blocks: Block[] = [
      { kind: "heading", text: text.heading },
      opening(m, input.name, text.body),
      { kind: "button", label: text.button, url },
    ];
    if (input.expiresInMinutes) blocks.push({ kind: "note", text: m.auth.expires(input.expiresInMinutes) });
    blocks.push({ kind: "note", text: text.ignore });
    blocks.push({ kind: "paragraph", text: m.common.regards(ctx.settings.shop.name) });

    return { locale, subject: text.subject, preheader: text.heading, blocks, attachments: [] };
  };
}

const passwordReset = linkTemplate("password_reset", (m, shop) => ({
  subject: m.auth.resetSubject(shop),
  heading: m.auth.resetHeading,
  body: m.auth.resetBody,
  button: m.auth.resetButton,
  ignore: m.auth.resetIgnore,
}));

const emailVerify = linkTemplate("email_verify", (m, shop) => ({
  subject: m.auth.verifySubject(shop),
  heading: m.auth.verifyHeading,
  body: m.auth.verifyBody,
  button: m.auth.verifyButton,
  ignore: m.auth.verifyIgnore,
}));

/* ------------------------------------------------------------------ */
/* Lieferantenbestellung                                               */
/* ------------------------------------------------------------------ */

function normalizeCsv(result: CsvResult, fallbackFilename: string): { filename: string; content: Buffer } | null {
  if (typeof result === "string") return { filename: fallbackFilename, content: Buffer.from(result, "utf8") };
  if (result instanceof Uint8Array) return { filename: fallbackFilename, content: Buffer.from(result) };
  if (result && typeof result === "object") {
    const raw = result.content ?? result.csv ?? result.bytes;
    const filename = typeof result.filename === "string" && result.filename.trim() !== "" ? result.filename : fallbackFilename;
    if (typeof raw === "string") return { filename, content: Buffer.from(raw, "utf8") };
    if (raw instanceof Uint8Array) return { filename, content: Buffer.from(raw) };
  }
  return null;
}

const supplierPurchaseOrder: Renderer = async (data, ctx) => {
  const input = parseData("supplier_purchase_order", z.object({ purchaseOrderId: uuid }), data);
  const db = await getDb();
  const [row] = await db
    .select({ po: purchaseOrders, supplier: suppliersTable })
    .from(purchaseOrders)
    .innerJoin(suppliersTable, eq(suppliersTable.id, purchaseOrders.supplierId))
    .where(eq(purchaseOrders.id, input.purchaseOrderId));
  if (!row) {
    throw new DomainError("purchase_order_not_found", `Lieferantenbestellung ${input.purchaseOrderId} nicht gefunden.`, {
      purchaseOrderId: input.purchaseOrderId,
    });
  }
  const { po, supplier } = row;
  const items = await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, po.id));
  const order = await requireOrder(po.orderId);

  // Lieferanten erhalten Englisch, italienische Lieferanten Italienisch.
  const locale: Locale = supplier.country?.toUpperCase() === "IT" ? "it" : "en";
  const m = messagesFor(locale);
  const money = (cents: number) => formatMoney(cents, locale);
  const shopName = ctx.settings.company.legalName || ctx.settings.shop.name;

  const { buildPurchaseOrderCsv } = await loadSuppliersCsv();
  const csv = normalizeCsv(await buildPurchaseOrderCsv(po.id), `${po.number}.csv`);
  if (!csv) throw new DomainError("purchase_order_csv_unavailable", `CSV fuer ${po.number} konnte nicht erzeugt werden.`, { purchaseOrderId: po.id });

  const goodsTotal = items.reduce((sum, item) => sum + item.quantity * item.unitCostCents, 0);
  const shipTo = addressLines(order.shippingAddress, locale);
  if (order.shippingAddress.phone) shipTo.push(`${m.supplier.phone} ${order.shippingAddress.phone}`);

  const blocks: Block[] = [
    { kind: "heading", text: m.supplier.heading(po.number) },
    opening(m, supplier.name, m.supplier.intro(shopName)),
    { kind: "pairs", rows: [{ label: m.supplier.reference, value: po.number }] },
    {
      kind: "table",
      header: [m.supplier.colSku, m.supplier.colItem, m.supplier.colQty, m.supplier.colUnitCost],
      rows: items.map((item) => [item.supplierSku, item.name, String(item.quantity), money(item.unitCostCents)]),
      numeric: [2, 3],
    },
    { kind: "pairs", rows: [{ label: m.supplier.totalCost, value: money(goodsTotal), strong: true }] },
    { kind: "lines", title: m.supplier.shipTo, lines: shipTo },
    { kind: "paragraph", text: m.supplier.confirm },
    { kind: "note", text: m.supplier.csvAttached },
    { kind: "paragraph", text: m.common.regards(shopName) },
  ];

  return {
    locale,
    subject: m.supplier.subject(po.number, shopName),
    preheader: m.supplier.heading(po.number),
    blocks,
    attachments: [{ filename: csv.filename, content: csv.content, contentType: "text/csv; charset=utf-8" }],
  };
};

/* ------------------------------------------------------------------ */
/* Systemmeldung                                                       */
/* ------------------------------------------------------------------ */

/**
 * Module melden entweder { subject, message } oder strukturierte Daten ({ kind, orderNumber, ... }).
 * Bekannte Arten (alerts.ts) erhalten Titel und Handlungsempfehlung in der Shopsprache; alle uebrigen
 * Datenfelder werden als "Beschriftung: Wert" aufgelistet (Betraege formatiert).
 */
const adminAlert: Renderer = async (data, ctx) => {
  const input = parseData(
    "admin_alert",
    z.looseObject({
      subject: z.string().trim().min(1).max(300).optional(),
      kind: z.string().trim().min(1).max(200).optional(),
      message: z.string().max(20_000).optional(),
    }),
    data,
  );
  const { locale } = ctx;
  const m = messagesFor(locale);
  const known = isAlertKind(input.kind) ? alertText(input.kind, locale) : null;
  const orderNumber = typeof input.orderNumber === "string" && input.orderNumber.trim() !== "" ? input.orderNumber.trim().slice(0, 60) : null;
  const title = input.subject ?? (known ? (orderNumber ? `${known.title} (${orderNumber})` : known.title) : (input.kind ?? m.admin.heading));
  const details = alertDetailLines(input, locale).join("\n").slice(0, 20_000);

  const blocks: Block[] = [
    { kind: "heading", text: m.admin.heading },
    { kind: "paragraph", text: title },
  ];
  if (input.message) blocks.push({ kind: "pre", text: input.message });
  else if (known) blocks.push({ kind: "paragraph", text: known.text });
  if (details) blocks.push({ kind: "pre", text: details });

  return {
    locale,
    subject: `[${ctx.settings.shop.name}] ${m.admin.subjectPrefix}: ${title}`,
    preheader: title,
    blocks,
    attachments: [],
  };
};

/* ------------------------------------------------------------------ */
/* Bewertung nach der Zustellung                                       */
/* ------------------------------------------------------------------ */

/** Hoechstzahl der Bewertungslinks je Mail (weitere Positionen findet der Kunde im Konto). */
export const REVIEW_REQUEST_MAX_ITEMS = 20;

/**
 * Bewertbare Positionen einer zugestellten Bestellung: Bestellung mit Kundenkonto (Bewertungen setzen die
 * Anmeldung voraus), Produkt existiert noch, Position noch nicht bewertet. Gleiche Regeln wie @/server/reviews.
 */
export async function reviewRequestItems(
  orderId: string,
): Promise<{ order: { number: string; userId: string | null; name: string | null }; items: { orderItemId: string; slug: string; name: string }[] } | null> {
  const db = await getDb();
  const [order] = await db
    .select({ number: ordersTable.number, userId: ordersTable.userId, deliveredAt: ordersTable.deliveredAt, shippingAddress: ordersTable.shippingAddress })
    .from(ordersTable)
    .where(eq(ordersTable.id, orderId))
    .limit(1);
  if (!order) return null;
  const rows = await db
    .select({ orderItemId: orderItems.id, slug: products.slug, name: orderItems.name, variantTitle: orderItems.variantTitle })
    .from(orderItems)
    .innerJoin(products, eq(products.id, orderItems.productId))
    .leftJoin(productReviews, eq(productReviews.orderItemId, orderItems.id))
    .where(and(eq(orderItems.orderId, orderId), isNull(productReviews.id)))
    .orderBy(asc(orderItems.position), asc(orderItems.id))
    .limit(REVIEW_REQUEST_MAX_ITEMS);
  return {
    order: { number: order.number, userId: order.userId, name: order.shippingAddress?.name ?? null },
    items: order.userId === null || order.deliveredAt === null
      ? []
      : rows.map((row) => ({
          orderItemId: row.orderItemId,
          slug: row.slug,
          name: row.variantTitle && row.variantTitle !== "Standard" ? `${row.name} (${row.variantTitle})` : row.name,
        })),
  };
}

const reviewRequest: Renderer = async (data, ctx) => {
  const input = parseData("review_request", z.object({ orderId: uuid }), data);
  const found = await reviewRequestItems(input.orderId);
  if (!found) throw new DomainError("order_not_found", `Bestellung ${input.orderId} nicht gefunden.`, { orderId: input.orderId });
  if (found.items.length === 0) {
    throw new DomainError("email_data_invalid", `Template review_request: keine bewertbaren Positionen in ${found.order.number}.`, {
      template: "review_request",
    });
  }
  const { locale } = ctx;
  const m = messagesFor(locale);
  const base = ctx.appUrl.replace(/\/+$/, "");
  const blocks: Block[] = [{ kind: "heading", text: m.review.heading }, opening(m, found.order.name, m.review.intro(found.order.number))];
  for (const item of found.items) {
    const url = safeHttpUrl(`${base}/${locale}${SHOP_ROUTES.review(item.slug, item.orderItemId)}`);
    if (url) blocks.push({ kind: "button", label: m.review.rate(item.name), url });
  }
  blocks.push({ kind: "note", text: m.review.note });
  blocks.push(...closing(m, ctx));
  return {
    locale,
    subject: m.review.subject(found.order.number, ctx.settings.shop.name),
    preheader: m.review.heading,
    blocks,
    attachments: [],
  };
};

/* ------------------------------------------------------------------ */
/* Einladung in die Verwaltung                                         */
/* ------------------------------------------------------------------ */

const staffInvite: Renderer = async (data, ctx) => {
  const input = parseData("staff_invite", linkDataSchema.extend({ role: z.string().trim().max(100).nullish() }), data);
  const url = safeHttpUrl(input.url);
  if (!url) throw new DomainError("email_data_invalid", "Template staff_invite: data.url ist keine http(s)-Adresse.", { template: "staff_invite" });
  const { locale } = ctx;
  const m = messagesFor(locale);
  const shop = ctx.settings.shop.name;
  const blocks: Block[] = [{ kind: "heading", text: m.staffInvite.heading }, opening(m, input.name, m.staffInvite.body(shop))];
  if (input.role) blocks.push({ kind: "pairs", rows: [{ label: m.staffInvite.role, value: input.role }] });
  blocks.push({ kind: "button", label: m.staffInvite.button, url });
  if (input.expiresInMinutes) blocks.push({ kind: "note", text: m.auth.expires(input.expiresInMinutes) });
  blocks.push({ kind: "note", text: m.staffInvite.ignore });
  blocks.push({ kind: "paragraph", text: m.common.regards(shop) });
  return { locale, subject: m.staffInvite.subject(shop), preheader: m.staffInvite.heading, blocks, attachments: [] };
};

/* ------------------------------------------------------------------ */
/* Marketing (Inhalt vom Marketing-Modul in der Sprache des Empfaengers) */
/* ------------------------------------------------------------------ */

const marketingText = (max: number) => z.string().trim().min(1).max(max);
const marketingDataSchema = z.object({
  subject: marketingText(300),
  heading: marketingText(300),
  paragraphs: z.array(marketingText(5000)).max(20),
  list: z.object({ title: marketingText(300), items: z.array(marketingText(1000)).max(200) }).optional(),
  button: z.object({ label: marketingText(200), url: z.string().max(2000) }).optional(),
  notes: z.array(marketingText(2000)).max(10).optional(),
  unsubscribe: z.object({ label: marketingText(200), hint: marketingText(1000), url: z.string().max(2000) }).optional(),
});
export type MarketingTemplateData = z.input<typeof marketingDataSchema>;

/**
 * Marketing-Mails: das Marketing-Modul liefert die Texte (5 Sprachen, src/server/marketing/texts.ts) und die
 * Links; das Layout und das Impressum kommen von hier. Werbung (Warenkorb-Erinnerung) ohne gueltigen
 * Abmeldelink wird nicht gerendert.
 */
function marketingTemplate(template: "marketing_confirm" | "marketing_abandoned_cart"): Renderer {
  return async (data, ctx) => {
    const input = parseData(template, marketingDataSchema, data);
    const unsubscribeUrl = input.unsubscribe ? safeHttpUrl(input.unsubscribe.url) : null;
    if (template === "marketing_abandoned_cart" && !unsubscribeUrl) {
      throw new DomainError("email_data_invalid", `Template ${template}: Abmeldelink fehlt oder ist keine http(s)-Adresse.`, { template });
    }
    const blocks: Block[] = [{ kind: "heading", text: input.heading }, ...input.paragraphs.map((text): Block => ({ kind: "paragraph", text }))];
    if (input.list && input.list.items.length > 0) blocks.push({ kind: "lines", title: input.list.title, lines: input.list.items });
    const buttonUrl = input.button ? safeHttpUrl(input.button.url) : null;
    if (input.button && buttonUrl) blocks.push({ kind: "button", label: input.button.label, url: buttonUrl });
    for (const note of input.notes ?? []) blocks.push({ kind: "note", text: note });
    if (input.unsubscribe && unsubscribeUrl) blocks.push({ kind: "link", text: input.unsubscribe.hint, label: input.unsubscribe.label, url: unsubscribeUrl });
    return { locale: ctx.locale, subject: input.subject, preheader: input.paragraphs[0] ?? input.heading, blocks, attachments: [] };
  };
}

/* ------------------------------------------------------------------ */
/* Kundenservice (Renderer im Modul service)                           */
/* ------------------------------------------------------------------ */

const serviceNotification: Renderer = async (data, ctx) => (await import("@/server/service")).renderServiceNotification(data, ctx);

export const TEMPLATES: Record<EmailTemplate, Renderer> = {
  order_confirmation: orderConfirmation,
  order_shipped: orderShipped,
  order_refunded: orderRefunded,
  order_cancelled: orderCancelled,
  invoice_available: invoiceAvailable,
  password_reset: passwordReset,
  email_verify: emailVerify,
  supplier_purchase_order: supplierPurchaseOrder,
  admin_alert: adminAlert,
  service_notification: serviceNotification,
  review_request: reviewRequest,
  marketing_confirm: marketingTemplate("marketing_confirm"),
  marketing_abandoned_cart: marketingTemplate("marketing_abandoned_cart"),
  staff_invite: staffInvite,
};
