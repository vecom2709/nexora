/**
 * Gemeinsames Geruest der Integrationstests: echte Fachmodule gegen eine frische In-Memory-Datenbank.
 * Ersetzt werden ausschliesslich die Aussenkanten: das Stripe-SDK (FakeStripe; Webhook-Signaturen prueft
 * weiterhin das echte SDK), fetch (VIES) und der SMTP-Transport (vi.mock("nodemailer") in der Testdatei).
 */
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { and, asc, eq, lte } from "drizzle-orm";
import { expect, vi } from "vitest";
import type { Db } from "@/db";
import { closeDb, createTestDb } from "@/db/testing";
import { getDb } from "@/db";
import { emailLog, invoices, jobs, ledgerEntries, orders, payments, products, purchaseOrders, refunds, suppliers, variants, type AddressSnapshot } from "@/db/schema";
import { createProduct, setProductStatus } from "@/server/catalog";
import { enableAutopilot, seedKnownLiquidity } from "@/server/control/test-helpers";
import { addToCart, applyDiscountCode, createShippingRate, placeOrder } from "@/server/checkout";
import type { CheckoutInput, VatClass } from "@/server/contracts";
import { runDueJobs } from "@/server/jobs";
import { createCheckoutSession, handleWebhook, setStripeClientForTesting } from "@/server/payments";
import { updateSettings } from "@/server/settings";
import { createSupplier } from "@/server/suppliers";
import { seedVatRates } from "@/server/tax";

export const WEBHOOK_SECRET = "whsec_integration_test_secret";
export const SUPPORT_EMAIL = "assistenza@bottega.example";

/* ------------------------------------------------------------------ */
/* Stripe-Ersatz                                                       */
/* ------------------------------------------------------------------ */

type FakeSession = {
  id: string;
  object: "checkout.session";
  url: string;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid" | "no_payment_required";
  payment_intent: string | null;
  amount_total: number;
  currency: string;
  expires_at: number;
  client_reference_id: string | null;
  metadata: Record<string, string>;
  customer_email: string | null;
  livemode: boolean;
};

type FakeRefund = {
  id: string;
  object: "refund";
  amount: number;
  currency: string;
  status: "pending" | "succeeded" | "failed" | "canceled";
  payment_intent: string;
  charge: string;
  reason: string | null;
  failure_reason: string | null;
  metadata: Record<string, string>;
};

/** Fuehrt Buch wie Stripe: Sessions, PaymentIntents, Charges, Erstattungen. Keine Netzaufrufe. */
/** Leere Stripe-Liste, die wie das SDK sowohl awaitbar als auch per for-await durchlaufbar ist. */
function emptyStripeList() {
  const page = { object: "list" as const, data: [] as never[], has_more: false };
  return Object.assign(Promise.resolve(page), {
    async *[Symbol.asyncIterator]() {
      // keine Eintraege
    },
  });
}

export class FakeStripe {
  readonly real = new Stripe("sk_test_integration_signature_only");
  readonly sessions = new Map<string, FakeSession>();
  readonly sessionParams = new Map<string, Stripe.Checkout.SessionCreateParams>();
  readonly intents = new Map<string, { id: string; amount: number; charge: string }>();
  readonly refundList: FakeRefund[] = [];
  /** Stripe-Gebuehr je Zahlung in Cent (Balance-Transaktion). */
  feeCents = 87;
  private counter = 0;
  private readonly idempotent = new Map<string, FakeSession>();

  private next(prefix: string): string {
    this.counter += 1;
    return `${prefix}_test_${String(this.counter).padStart(6, "0")}${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  }

  /** Summe der an Stripe uebergebenen Positionen (Menge x Einzelbetrag). */
  lineItemTotal(sessionId: string): number {
    const params = this.sessionParams.get(sessionId);
    if (!params?.line_items) throw new Error(`Keine Positionen fuer Session ${sessionId}`);
    return params.line_items.reduce((sum, item) => sum + (item.quantity ?? 0) * (item.price_data?.unit_amount ?? 0), 0);
  }

  /** Kunde bezahlt die Session: PaymentIntent und Charge entstehen. Liefert das Session-Objekt fuer das Event. */
  pay(sessionId: string): FakeSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Unbekannte Session ${sessionId}`);
    if (session.status !== "open") throw new Error(`Session ${sessionId} ist ${session.status}`);
    const intentId = this.next("pi");
    this.intents.set(intentId, { id: intentId, amount: session.amount_total, charge: this.next("ch") });
    session.status = "complete";
    session.payment_status = "paid";
    session.payment_intent = intentId;
    return { ...session };
  }

  /** Signiertes Webhook-Event (echte Signatur ueber das SDK). */
  event(type: string, object: unknown, id = this.next("evt")): { body: string; signature: string; id: string } {
    const body = JSON.stringify({
      id,
      object: "event",
      api_version: "2026-11-18.endive",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type,
      data: { object },
    });
    const signature = this.real.webhooks.generateTestHeaderString({ payload: body, secret: WEBHOOK_SECRET });
    return { body, signature, id };
  }

  /** Die Schnittstelle, die das Zahlungsmodul vom SDK verwendet. */
  readonly client = {
    webhooks: this.real.webhooks,
    // Abgleich von Guthaben, Auszahlungen und Disputes (Control Center): leeres Testkonto.
    balance: { retrieve: async () => ({ object: "balance", livemode: false, available: [{ amount: 0, currency: "eur" }], pending: [{ amount: 0, currency: "eur" }] }) },
    payouts: { list: () => emptyStripeList() },
    disputes: { list: () => emptyStripeList() },
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams, options?: { idempotencyKey?: string }) => {
          const key = options?.idempotencyKey;
          const known = key ? this.idempotent.get(key) : undefined;
          if (known) return { ...known };
          const id = this.next("cs");
          const amount = (params.line_items ?? []).reduce((sum, item) => sum + (item.quantity ?? 0) * (item.price_data?.unit_amount ?? 0), 0);
          const session: FakeSession = {
            id,
            object: "checkout.session",
            url: `https://checkout.stripe.test/c/pay/${id}`,
            status: "open",
            payment_status: "unpaid",
            payment_intent: null,
            amount_total: amount,
            currency: "eur",
            expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
            client_reference_id: params.client_reference_id ?? null,
            metadata: { ...((params.metadata ?? {}) as Record<string, string>) },
            customer_email: params.customer_email ?? null,
            livemode: false,
          };
          this.sessions.set(id, session);
          this.sessionParams.set(id, params);
          if (key) this.idempotent.set(key, session);
          return { ...session };
        },
        retrieve: async (id: string) => {
          const session = this.sessions.get(id);
          if (!session) throw new Error(`No such checkout.session: ${id}`);
          return { ...session };
        },
        expire: async (id: string) => {
          const session = this.sessions.get(id);
          if (!session) throw new Error(`No such checkout.session: ${id}`);
          if (session.status !== "open") throw new Error("Only Checkout Sessions with a status in [open] can be expired.");
          session.status = "expired";
          return { ...session };
        },
      },
    },
    paymentIntents: {
      retrieve: async (id: string) => {
        const intent = this.intents.get(id);
        if (!intent) throw new Error(`No such payment_intent: ${id}`);
        return { id, object: "payment_intent", amount: intent.amount, amount_received: intent.amount, currency: "eur", latest_charge: this.charge(intent.charge) };
      },
    },
    charges: {
      retrieve: async (id: string) => this.charge(id),
    },
    refunds: {
      create: async (params: Stripe.RefundCreateParams) => {
        const intent = this.intents.get(String(params.payment_intent));
        if (!intent) throw new Error(`No such payment_intent: ${String(params.payment_intent)}`);
        const refund: FakeRefund = {
          id: this.next("re"),
          object: "refund",
          amount: params.amount ?? intent.amount,
          currency: "eur",
          // Wie bei Kartenzahlungen: Stripe bestaetigt zunaechst nur die Annahme, der Abschluss kommt per Webhook.
          status: "pending",
          payment_intent: intent.id,
          charge: intent.charge,
          reason: params.reason ?? null,
          failure_reason: null,
          metadata: { ...((params.metadata ?? {}) as Record<string, string>) },
        };
        this.refundList.push(refund);
        return { ...refund };
      },
      list: (params: { charge?: string }) => {
        const rows = this.refundList.filter((r) => !params.charge || r.charge === params.charge).map((r) => ({ ...r }));
        return {
          async *[Symbol.asyncIterator]() {
            for (const row of rows) yield row;
          },
        };
      },
    },
  };

  private charge(id: string) {
    const intent = [...this.intents.values()].find((i) => i.charge === id);
    if (!intent) throw new Error(`No such charge: ${id}`);
    return {
      id,
      object: "charge",
      amount: intent.amount,
      currency: "eur",
      payment_intent: intent.id,
      payment_method_details: { type: "card" },
      balance_transaction: { id: `txn_test_${id.slice(-10)}`, object: "balance_transaction", fee: this.feeCents, currency: "eur", created: Math.floor(Date.now() / 1000) },
    };
  }

  /** Stripe schliesst eine Erstattung ab; liefert das Objekt fuer das Event refund.updated. */
  settleRefund(refundId: string, status: FakeRefund["status"] = "succeeded"): FakeRefund {
    const refund = this.refundList.find((r) => r.id === refundId);
    if (!refund) throw new Error(`Unbekannte Erstattung ${refundId}`);
    refund.status = status;
    return { ...refund };
  }

  chargeObject(paymentIntentId: string) {
    const intent = this.intents.get(paymentIntentId);
    if (!intent) throw new Error(`Unbekannter PaymentIntent ${paymentIntentId}`);
    return this.charge(intent.charge);
  }
}

/* ------------------------------------------------------------------ */
/* Umgebung                                                            */
/* ------------------------------------------------------------------ */

export type Regime = "forfettario" | "ordinario";

export type World = { db: Db; stripe: FakeStripe; viesCalls: { countryCode: string; vatNumber: string }[] };

const ENV: Record<string, string> = {
  APP_URL: "https://shop.example",
  STRIPE_SECRET_KEY: "sk_test_integration_0000000000",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_LIVE_MODE_CONFIRMED: "false",
  SMTP_HOST: "smtp.integration.test",
  SMTP_PORT: "587",
  SMTP_USER: "",
  SMTP_PASSWORD: "",
  SMTP_FROM: "ordini@bottega.example",
  DATABASE_URL: "",
};

/** Frische Datenbank, Steuersaetze, vollstaendige Firmendaten, Stripe-Ersatz und VIES-Antwort. */
export async function createWorld(options: { regime: Regime; ossRegistered?: boolean; viesValid?: boolean | null }): Promise<World> {
  for (const [key, value] of Object.entries(ENV)) process.env[key] = value;
  const db = await createTestDb();
  await seedVatRates();
  await updateSettings({
    shop: { name: "Bottega Uno", defaultLocale: "it", supportEmail: SUPPORT_EMAIL, unpaidOrderTimeoutMinutes: 60 },
    company: {
      legalName: "Bottega Uno di Mario Rossi",
      vatNumber: "12345678903",
      codiceFiscale: "12345678903",
      email: "info@bottega.example",
      pec: "bottega@pec.example",
      address: { line1: "Via Dante 5", postalCode: "20121", city: "Milano", province: "MI", country: "IT" },
    },
    tax: { regime: options.regime, ossRegistered: options.ossRegistered ?? false, pricesIncludeVat: true },
  });

  // Bestellautomatik wie im Betrieb mit Autopilot: bekannte Liquiditaet und grosszuegige Limits.
  // Die Sperren des Control Centers selbst prueft src/server/control.
  await enableAutopilot();
  await seedKnownLiquidity({ availableCents: 10_000_000, bankCents: 10_000_000 });
  process.env.STRIPE_SECRET_KEY = ENV.STRIPE_SECRET_KEY;

  const stripe = new FakeStripe();
  setStripeClientForTesting(stripe.client as unknown as Stripe);

  const viesCalls: World["viesCalls"] = [];
  vi.stubGlobal("fetch", async (url: unknown, init?: { body?: unknown }) => {
    if (!String(url).includes("ec.europa.eu/taxation_customs/vies")) throw new Error(`Unerwarteter Netzaufruf im Test: ${String(url)}`);
    viesCalls.push(JSON.parse(String(init?.body ?? "{}")) as { countryCode: string; vatNumber: string });
    if (options.viesValid === null) return new Response("unavailable", { status: 503 });
    const valid = options.viesValid ?? true;
    return new Response(JSON.stringify({ valid, userError: valid ? "VALID" : "INVALID", name: "Muster GmbH", address: "Hauptstr. 1\n10115 Berlin" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { db, stripe, viesCalls };
}

export async function destroyWorld(): Promise<void> {
  setStripeClientForTesting(null);
  vi.unstubAllGlobals();
  await closeDb();
}

/* ------------------------------------------------------------------ */
/* Stammdaten                                                          */
/* ------------------------------------------------------------------ */

let sequence = 0;

export async function addSupplier(code: string): Promise<string> {
  const supplier = await createSupplier({
    code,
    name: `Fornitore ${code}`,
    // Feed-Lieferant mit Bestellung per E-Mail: nur mit Feedstand ist der Bestand fuer den Autopilot bekannt.
    type: "csv_feed",
    feedUrl: `https://feeds.${code.toLowerCase()}.example/listino.csv`,
    orderEmail: `ordini@${code.toLowerCase()}.example`,
    country: "IT",
    autoForward: true,
  });
  // Bestand gilt als bekannt (frischer Feedstand); ohne ihn haelt das Control Center automatische Bestellungen an.
  await (await getDb()).update(suppliers).set({ lastSyncAt: new Date() }).where(eq(suppliers.id, supplier.id));
  return supplier.id;
}

export type ProductSpec = { name: string; priceCents: number; costCents: number; stock: number; vatClass?: VatClass; supplierId: string | null };

/** Legt ein aktives Produkt mit einer Variante ueber die Verwaltungsfunktionen des Katalogs an. */
export async function addProduct(spec: ProductSpec): Promise<{ productId: string; variantId: string; sku: string }> {
  sequence += 1;
  const sku = `ART-${String(sequence).padStart(4, "0")}`;
  const product = await createProduct({
    supplierId: spec.supplierId,
    vatClass: spec.vatClass ?? "standard",
    translations: [{ locale: "it", name: spec.name, description: "Descrizione del prodotto." }],
    variants: [{ sku, priceCents: spec.priceCents, costCents: spec.costCents, stock: spec.stock, supplierSku: `F-${sku}`, weightGrams: 400 }],
  });
  await setProductStatus(product.id, "active");
  // Testprodukte gelten als GPSR-geprueft; die Compliance-Pruefung selbst testet src/server/compliance.
  await (await getDb()).update(products).set({ complianceStatus: "ok" }).where(eq(products.id, product.id));
  const variant = product.variants[0];
  if (!variant) throw new Error("Produkt ohne Variante");
  return { productId: product.id, variantId: variant.id, sku };
}

export async function addShippingRate(priceCents: number, countries: string[] = ["IT", "DE", "FR", "AT", "ES"]): Promise<string> {
  const rate = await createShippingRate({ name: "Corriere espresso", countries, priceCents });
  return rate.id;
}

export const ADDRESS_IT: AddressSnapshot = { name: "Giulia Bianchi", line1: "Via Roma 12", postalCode: "00184", city: "Roma", province: "RM", country: "IT", phone: "+39 06 1234567" };
export const ADDRESS_DE: AddressSnapshot = { name: "Erika Mustermann", line1: "Hauptstrasse 1", postalCode: "10115", city: "Berlin", country: "DE" };

/* ------------------------------------------------------------------ */
/* Ablaufschritte                                                      */
/* ------------------------------------------------------------------ */

export type Placed = { orderId: string; orderNumber: string; accessToken: string; cartToken: string };

export async function fillCart(items: { variantId: string; quantity: number }[], discountCode?: string): Promise<string> {
  let cartToken: string | null = null;
  for (const item of items) {
    const added = await addToCart(cartToken, item.variantId, item.quantity, "it");
    cartToken = added.cartToken;
  }
  if (!cartToken) throw new Error("Leerer Warenkorb");
  if (discountCode) await applyDiscountCode(cartToken, discountCode, "it");
  return cartToken;
}

export async function checkout(
  cartToken: string,
  shippingRateId: string,
  overrides: Partial<CheckoutInput> = {},
): Promise<Placed> {
  const result = await placeOrder({
    cartToken,
    email: "cliente@example.com",
    locale: "it",
    customerType: "b2c",
    billingAddress: ADDRESS_IT,
    shippingAddress: ADDRESS_IT,
    shippingRateId,
    termsAccepted: true,
    ...overrides,
  });
  return { ...result, cartToken };
}

/** Checkout-Session anlegen, bezahlen, signiertes Event zustellen. */
export async function payOrder(world: World, placed: Placed): Promise<{ sessionId: string; paymentIntentId: string; event: { body: string; signature: string; id: string } }> {
  const { sessionId } = await createCheckoutSession({ orderId: placed.orderId, accessToken: placed.accessToken });
  const session = world.stripe.pay(sessionId);
  const event = world.stripe.event("checkout.session.completed", session);
  const result = await handleWebhook(event.body, event.signature);
  expect(result).toEqual({ handled: true, type: "checkout.session.completed" });
  return { sessionId, paymentIntentId: String(session.payment_intent), event };
}

/** Faellige Jobs verarbeiten, bis keiner mehr faellig ist. Schlaegt fehl, wenn ein Job scheitert. */
export async function drainJobs(world: World): Promise<number> {
  let total = 0;
  for (let round = 0; round < 50; round++) {
    const processed = await runDueJobs({ limit: 100 });
    total += processed;
    if (processed === 0) break;
  }
  const failed = (await world.db.select().from(jobs)).filter((job) => job.status === "dead" || job.lastError !== null);
  expect(
    failed.map((job) => `${job.type}: ${job.lastError}`),
    "kein Job darf scheitern",
  ).toEqual([]);
  const due = await world.db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.status, "pending"), lte(jobs.runAt, new Date())));
  expect(due, "nach dem Abarbeiten ist kein Job mehr faellig").toHaveLength(0);
  return total;
}

/* ------------------------------------------------------------------ */
/* Abfragen                                                            */
/* ------------------------------------------------------------------ */

export async function orderRow(world: World, orderId: string) {
  const [row] = await world.db.select().from(orders).where(eq(orders.id, orderId));
  if (!row) throw new Error("Bestellung fehlt");
  return row;
}

export async function documentsOf(world: World, orderId: string) {
  return world.db.select().from(invoices).where(eq(invoices.orderId, orderId)).orderBy(asc(invoices.issuedAt), asc(invoices.number));
}

export async function ledgerOf(world: World, orderId: string, type?: (typeof ledgerEntries.$inferSelect)["type"]) {
  const rows = await world.db.select().from(ledgerEntries).where(eq(ledgerEntries.orderId, orderId)).orderBy(asc(ledgerEntries.createdAt));
  return type ? rows.filter((row) => row.type === type) : rows;
}

export async function paymentsOf(world: World, orderId: string) {
  return world.db.select().from(payments).where(eq(payments.orderId, orderId));
}

export async function refundsOf(world: World, orderId: string) {
  return world.db.select().from(refunds).where(eq(refunds.orderId, orderId)).orderBy(asc(refunds.createdAt));
}

export async function purchaseOrdersOf(world: World, orderId: string) {
  return world.db.select().from(purchaseOrders).where(eq(purchaseOrders.orderId, orderId)).orderBy(asc(purchaseOrders.number));
}

export async function mailsOf(world: World, template?: string) {
  const rows = await world.db.select().from(emailLog).orderBy(asc(emailLog.createdAt));
  return template ? rows.filter((row) => row.template === template) : rows;
}

export async function stockOf(world: World, variantId: string): Promise<number> {
  const [row] = await world.db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, variantId));
  if (!row) throw new Error("Variante fehlt");
  return row.stock;
}

export const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** Dezimalbetraege eines XML-Elements ("12.34") als Cent. */
export function xmlAmounts(xml: string, tag: string): number[] {
  return [...xml.matchAll(new RegExp(`<${tag}>(-?\\d+\\.\\d{2})</${tag}>`, "g"))].map((match) => Math.round(Number(match[1]) * 100));
}
