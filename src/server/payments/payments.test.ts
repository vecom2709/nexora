import { createHash, randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { accountingPeriods, orderItems, orders, payments, refunds, stripeEvents } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError, type OrdersModule } from "@/server/contracts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

vi.mock("@/server/orders", () => ({
  markOrderPaid: vi.fn(),
  cancelUnpaidOrder: vi.fn(),
  onRefundSucceeded: vi.fn(),
}));
vi.mock("@/server/accounting", async () => {
  // Periodenpruefung echt (Testdatenbank), nur die Journalbuchung selbst ist ersetzt.
  const periods = await vi.importActual<typeof import("@/server/accounting/periods")>("@/server/accounting/periods");
  return { recordLedgerEntry: vi.fn(), ledgerDateInOpenPeriod: periods.ledgerDateInOpenPeriod };
});
vi.mock("@/server/jobs", () => ({ enqueueJob: vi.fn() }));
vi.mock("@/server/auth", () => ({
  audit: vi.fn(),
  hashToken: (token: string) => createHash("sha256").update(token).digest("hex"),
}));

import { recordLedgerEntry } from "@/server/accounting";
import { audit } from "@/server/auth";
import { enqueueJob } from "@/server/jobs";
import { cancelUnpaidOrder, markOrderPaid, onRefundSucceeded } from "@/server/orders";
import { updateSettings } from "@/server/settings";
import { POST } from "@/app/api/stripe/webhook/route";
import {
  createCheckoutSession,
  getStripeStatus,
  handleWebhook,
  isStripeConfigured,
  refundOrder,
  setStripeClientForTesting,
  stripeMode,
  syncPaymentFee,
} from "./index";

// Platzhalter ohne Bezug zu einem echten Konto; zusammengesetzt, damit kein schluesselaehnlicher Text in der Datei steht.
const TEST_KEY = ["sk", "test", "unitplaceholder"].join("_");
const LIVE_KEY = ["sk", "live", "unitplaceholder"].join("_");
const RESTRICTED_LIVE_KEY = ["rk", "live", "unitplaceholder"].join("_");
const WEBHOOK_SECRET = ["whsec", "unitplaceholder"].join("_");
const ACCESS_TOKEN = "guest-access-token-0123456789";

const ENV_KEYS = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_LIVE_MODE_CONFIRMED", "APP_URL"] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

/** Echter SDK-Client (echte Signaturpruefung), dessen Netzwerkzugriff hart gesperrt ist. */
function makeStripe(): Stripe {
  return new Stripe(TEST_KEY, {
    maxNetworkRetries: 0,
    httpClient: Stripe.createFetchHttpClient(async () => {
      throw new Error("Netzwerkzugriff ist in Tests gesperrt");
    }),
  });
}

let stripe: Stripe;

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
  return "no_error";
}

const address = { name: "Mario Rossi", line1: "Via Roma 1", postalCode: "20100", city: "Milano", province: "MI", country: "IT" };
let orderSeq = 0;

type ItemSeed = { name: string; variantTitle?: string; quantity: number; unitGrossCents: number; grossCents: number };

async function seedOrder(opts: {
  items: ItemSeed[];
  totalCents: number;
  shippingNetCents?: number;
  taxCents?: number;
  status?: (typeof orders.$inferInsert)["status"];
  locale?: string;
  createdAt?: Date;
  sessionId?: string | null;
}) {
  const db = await getDb();
  orderSeq += 1;
  const [order] = await db
    .insert(orders)
    .values({
      number: `O-2026-${String(orderSeq).padStart(6, "0")}`,
      email: "kunde@example.com",
      status: opts.status ?? "pending_payment",
      locale: opts.locale ?? "de",
      billingAddress: address,
      shippingAddress: address,
      shippingMethodName: "Standard",
      itemsNetCents: opts.totalCents - (opts.shippingNetCents ?? 0) - (opts.taxCents ?? 0),
      shippingNetCents: opts.shippingNetCents ?? 0,
      taxCents: opts.taxCents ?? 0,
      totalCents: opts.totalCents,
      taxCountry: "IT",
      taxRegime: "forfettario",
      taxTreatment: "forfettario_no_vat",
      accessTokenHash: sha256(ACCESS_TOKEN),
      termsAcceptedAt: new Date(),
      stripeCheckoutSessionId: opts.sessionId ?? null,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  if (!order) throw new Error("Bestellung nicht angelegt");
  for (const item of opts.items) {
    await db.insert(orderItems).values({
      orderId: order.id,
      sku: `SKU-${randomUUID().slice(0, 8)}`,
      name: item.name,
      variantTitle: item.variantTitle ?? "",
      quantity: item.quantity,
      unitNetCents: item.unitGrossCents,
      unitGrossCents: item.unitGrossCents,
      vatRateBp: 0,
      netCents: item.grossCents,
      vatCents: 0,
      grossCents: item.grossCents,
    });
  }
  return order;
}

async function seedPaidOrder(amountCents = 5000) {
  const db = await getDb();
  const order = await seedOrder({
    status: "paid",
    totalCents: amountCents,
    items: [{ name: "Artikel", quantity: 1, unitGrossCents: amountCents, grossCents: amountCents }],
  });
  const suffix = randomUUID().slice(0, 8);
  const [payment] = await db
    .insert(payments)
    .values({
      orderId: order.id,
      stripePaymentIntentId: `pi_${suffix}`,
      stripeChargeId: `ch_${suffix}`,
      amountCents,
      status: "succeeded",
      method: "card",
    })
    .returning();
  if (!payment) throw new Error("Zahlung nicht angelegt");
  return { order, payment };
}

function sessionObject(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: `cs_test_${randomUUID().slice(0, 8)}`,
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    amount_total: 0,
    currency: "eur",
    metadata: {},
    client_reference_id: null,
    payment_intent: null,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    url: null,
    ...overrides,
  };
}

function signedEvent(type: string, object: Record<string, unknown>, opts: { id?: string; livemode?: boolean } = {}) {
  const payload = JSON.stringify({
    id: opts.id ?? `evt_${randomUUID().slice(0, 12)}`,
    object: "event",
    api_version: Stripe.API_VERSION,
    created: Math.floor(Date.now() / 1000),
    livemode: opts.livemode ?? false,
    type,
    data: { object },
  });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return { payload, header };
}

function asyncList<T>(items: T[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const item of items) yield item;
    },
  };
}

/** markOrderPaid des (gemockten) Bestellmoduls legt wie das Original den Zahlungsdatensatz an. */
function markOrderPaidWritesPayment() {
  vi.mocked(markOrderPaid).mockImplementation(async (input: Parameters<OrdersModule["markOrderPaid"]>[0]) => {
    const db = await getDb();
    await db
      .insert(payments)
      .values({
        orderId: input.orderId,
        stripePaymentIntentId: input.stripePaymentIntentId,
        stripeChargeId: input.stripeChargeId ?? null,
        amountCents: input.amountCents,
        method: input.method ?? null,
        status: "succeeded",
        livemode: input.livemode,
      })
      .onConflictDoNothing();
    await db.update(orders).set({ status: "paid" }).where(eq(orders.id, input.orderId));
  });
}

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  await createTestDb();
});

afterAll(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  setStripeClientForTesting(null);
  await closeDb();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(markOrderPaid).mockReset();
  vi.mocked(cancelUnpaidOrder).mockReset();
  vi.mocked(onRefundSucceeded).mockReset();
  process.env.STRIPE_SECRET_KEY = TEST_KEY;
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.STRIPE_LIVE_MODE_CONFIRMED = "false";
  process.env.APP_URL = "https://shop.example.com/";
  stripe = makeStripe();
  setStripeClientForTesting(stripe);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ */

describe("Live-Schluessel-Riegel", () => {
  it("meldet den Testmodus", () => {
    expect(stripeMode()).toBe("test");
    expect(isStripeConfigured()).toBe(true);
  });

  it("ist ohne Schluessel nicht konfiguriert", async () => {
    process.env.STRIPE_SECRET_KEY = "";
    expect(stripeMode()).toBe("unconfigured");
    expect(isStripeConfigured()).toBe(false);
    expect(await codeOf(createCheckoutSession({ orderId: randomUUID(), accessToken: ACCESS_TOKEN }))).toBe("stripe_not_configured");
  });

  it("lehnt Schluessel mit unbekanntem Format ab", async () => {
    process.env.STRIPE_SECRET_KEY = "irgendwas";
    expect(stripeMode()).toBe("unconfigured");
    expect(await codeOf(syncPaymentFee((await seedPaidOrder()).payment.id))).toBe("stripe_not_configured");
  });

  it.each([LIVE_KEY, RESTRICTED_LIVE_KEY])("sperrt Live-Schluessel ohne ausdrueckliche Freigabe", async (key) => {
    process.env.STRIPE_SECRET_KEY = key;
    for (const flag of ["false", "", "1", "TRUE", "yes"]) {
      process.env.STRIPE_LIVE_MODE_CONFIRMED = flag;
      expect(stripeMode()).toBe("unconfigured");
      expect(isStripeConfigured()).toBe(false);
    }
    const create = vi.spyOn(stripe.checkout.sessions, "create");
    const order = await seedOrder({ totalCents: 1000, items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] });
    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN }))).toBe("stripe_live_not_confirmed");
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 100 }))).toBe("stripe_live_not_confirmed");
    const { payload, header } = signedEvent("checkout.session.completed", sessionObject({}));
    expect(await codeOf(handleWebhook(payload, header))).toBe("stripe_live_not_confirmed");
    expect(create).not.toHaveBeenCalled();
  });

  it("akzeptiert Live-Schluessel nur mit STRIPE_LIVE_MODE_CONFIRMED=true", () => {
    process.env.STRIPE_SECRET_KEY = LIVE_KEY;
    process.env.STRIPE_LIVE_MODE_CONFIRMED = "true";
    expect(stripeMode()).toBe("live");
    expect(isStripeConfigured()).toBe(true);
  });
});

describe("createCheckoutSession", () => {
  it("uebergibt Einzelpositionen, deren Summe exakt der Bestellsumme entspricht", async () => {
    const order = await seedOrder({
      locale: "it",
      totalCents: 3998 + 2497 + 590,
      shippingNetCents: 590,
      items: [
        { name: "Maglietta", variantTitle: "Nero / M", quantity: 2, unitGrossCents: 1999, grossCents: 3998 },
        { name: "Calze", quantity: 3, unitGrossCents: 999, grossCents: 2497 },
      ],
    });
    const create = vi
      .spyOn(stripe.checkout.sessions, "create")
      .mockResolvedValue({ id: "cs_test_new", url: "https://checkout.stripe.test/c/pay/cs_test_new", status: "open" } as never);

    const before = Math.floor(Date.now() / 1000);
    const result = await createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN });
    expect(result).toEqual({ url: "https://checkout.stripe.test/c/pay/cs_test_new", sessionId: "cs_test_new" });

    expect(create).toHaveBeenCalledTimes(1);
    const [params, options] = create.mock.calls[0] as unknown as [Stripe.Checkout.SessionCreateParams, { idempotencyKey: string }];
    expect(params.mode).toBe("payment");
    expect(params.automatic_tax).toEqual({ enabled: false });
    expect(params.customer_email).toBe("kunde@example.com");
    expect(params.locale).toBe("it");
    expect(params.client_reference_id).toBe(order.id);
    expect(params.metadata).toEqual({ orderId: order.id, orderNumber: order.number });
    expect(params.payment_intent_data?.metadata).toEqual({ orderId: order.id, orderNumber: order.number });
    expect(params.success_url).toBe(`https://shop.example.com/it/order/${order.number}?token=${ACCESS_TOKEN}&paid=1`);
    expect(params.cancel_url).toBe(`https://shop.example.com/it/checkout?cancelled=${order.number}`);

    const lineItems = params.line_items ?? [];
    expect(lineItems.length).toBe(3);
    expect(lineItems.map((l) => [l.price_data?.product_data?.name, l.price_data?.unit_amount, l.quantity])).toEqual(
      expect.arrayContaining([
        ["Maglietta - Nero / M", 1999, 2],
        ["3 x Calze", 2497, 1],
        ["Spedizione: Standard", 590, 1],
      ]),
    );
    for (const line of lineItems) expect(line.price_data?.currency).toBe("eur");
    const sum = lineItems.reduce((s, l) => s + (l.price_data?.unit_amount ?? 0) * (l.quantity ?? 0), 0);
    expect(sum).toBe(order.totalCents);

    // Standard-Timeout 120 Minuten ab Bestellzeit.
    expect(params.expires_at).toBeGreaterThanOrEqual(before + 119 * 60);
    expect(params.expires_at).toBeLessThanOrEqual(before + 121 * 60);
    expect(options.idempotencyKey).toBe(`checkout:${order.id}:first:${params.expires_at}`);

    const db = await getDb();
    const [stored] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(stored?.stripeCheckoutSessionId).toBe("cs_test_new");
  });

  it("haelt bei kurzem Timeout das Stripe-Minimum von 30 Minuten ein", async () => {
    await updateSettings({ shop: { unpaidOrderTimeoutMinutes: 15 } });
    try {
      const order = await seedOrder({ totalCents: 1000, items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] });
      const create = vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({ id: "cs_test_min", url: "https://checkout.stripe.test/min" } as never);
      const now = Math.floor(Date.now() / 1000);
      await createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN });
      const params = create.mock.calls[0]?.[0] as Stripe.Checkout.SessionCreateParams;
      expect((params.expires_at ?? 0) - now).toBeGreaterThanOrEqual(30 * 60);
    } finally {
      await updateSettings({ shop: { unpaidOrderTimeoutMinutes: 120 } });
    }
  });

  it("verwendet die URL einer offenen Session wieder", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_open",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    const retrieve = vi.spyOn(stripe.checkout.sessions, "retrieve").mockResolvedValue({
      id: "cs_test_open",
      status: "open",
      url: "https://checkout.stripe.test/open",
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    } as never);
    const create = vi.spyOn(stripe.checkout.sessions, "create");
    const result = await createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN });
    expect(result).toEqual({ url: "https://checkout.stripe.test/open", sessionId: "cs_test_open" });
    expect(retrieve).toHaveBeenCalledWith("cs_test_open");
    expect(create).not.toHaveBeenCalled();
  });

  it("erstellt nach abgelaufener Session eine neue mit eigenem Idempotency-Key", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_old",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    vi.spyOn(stripe.checkout.sessions, "retrieve").mockResolvedValue({ id: "cs_test_old", status: "expired", url: null, expires_at: 1 } as never);
    const create = vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({ id: "cs_test_fresh", url: "https://checkout.stripe.test/fresh" } as never);
    const result = await createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN });
    expect(result.sessionId).toBe("cs_test_fresh");
    const options = create.mock.calls[0]?.[1] as { idempotencyKey: string };
    expect(options.idempotencyKey.startsWith(`checkout:${order.id}:cs_test_old:`)).toBe(true);
  });

  it("schliesst eine kurz vor Ablauf stehende offene Session, bevor eine neue entsteht", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_ending",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    const retrieve = vi
      .spyOn(stripe.checkout.sessions, "retrieve")
      .mockResolvedValue({ id: "cs_test_ending", status: "open", payment_status: "unpaid", url: "https://checkout.stripe.test/ending", expires_at: Math.floor(Date.now() / 1000) + 30 } as never);
    const expire = vi.spyOn(stripe.checkout.sessions, "expire").mockResolvedValue({ id: "cs_test_ending", status: "expired" } as never);
    const create = vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({ id: "cs_test_next", url: "https://checkout.stripe.test/next" } as never);

    const result = await createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN });
    expect(result.sessionId).toBe("cs_test_next");
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(expire).toHaveBeenCalledWith("cs_test_ending");
    // Erst schliessen, dann anlegen: zu keiner Zeit zwei zahlbare Sessions.
    expect(expire.mock.invocationCallOrder[0]!).toBeLessThan(create.mock.invocationCallOrder[0]!);
    const options = create.mock.calls[0]?.[1] as { idempotencyKey: string };
    expect(options.idempotencyKey.startsWith(`checkout:${order.id}:cs_test_ending:`)).toBe(true);
    const db = await getDb();
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]?.stripeCheckoutSessionId).toBe("cs_test_next");
  });

  it("legt keine neue Session an, wenn die alte beim Schliessen gerade bezahlt wurde", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_race",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    const soon = Math.floor(Date.now() / 1000) + 30;
    vi.spyOn(stripe.checkout.sessions, "retrieve")
      .mockResolvedValueOnce({ id: "cs_test_race", status: "open", payment_status: "unpaid", url: "https://checkout.stripe.test/race", expires_at: soon } as never)
      .mockResolvedValueOnce({ id: "cs_test_race", status: "complete", payment_status: "paid", url: null, expires_at: soon } as never);
    vi.spyOn(stripe.checkout.sessions, "expire").mockRejectedValue(new Error("Only Checkout Sessions with a status in [open] can be expired."));
    const create = vi.spyOn(stripe.checkout.sessions, "create");

    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN }))).toBe("checkout_already_completed");
    expect(create).not.toHaveBeenCalled();
    const db = await getDb();
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]?.stripeCheckoutSessionId).toBe("cs_test_race");
  });

  it("legt eine neue Session an, wenn die alte beim Schliessen bereits von selbst abgelaufen war", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_gone",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    const soon = Math.floor(Date.now() / 1000) + 30;
    vi.spyOn(stripe.checkout.sessions, "retrieve")
      .mockResolvedValueOnce({ id: "cs_test_gone", status: "open", payment_status: "unpaid", url: "https://checkout.stripe.test/gone", expires_at: soon } as never)
      .mockResolvedValueOnce({ id: "cs_test_gone", status: "expired", payment_status: "unpaid", url: null, expires_at: soon } as never);
    vi.spyOn(stripe.checkout.sessions, "expire").mockRejectedValue(new Error("Only Checkout Sessions with a status in [open] can be expired."));
    const create = vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({ id: "cs_test_after", url: "https://checkout.stripe.test/after" } as never);

    expect((await createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN })).sessionId).toBe("cs_test_after");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("meldet eine bezahlte Session auch dann, wenn Stripe sie noch als offen fuehrt", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_paid_open",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    vi.spyOn(stripe.checkout.sessions, "retrieve").mockResolvedValue({ id: "cs_test_paid_open", status: "open", payment_status: "paid", url: "https://checkout.stripe.test/x", expires_at: Math.floor(Date.now() / 1000) + 3600 } as never);
    const expire = vi.spyOn(stripe.checkout.sessions, "expire");
    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN }))).toBe("checkout_already_completed");
    expect(expire).not.toHaveBeenCalled();
  });

  it("meldet eine bereits abgeschlossene Session", async () => {
    const order = await seedOrder({
      sessionId: "cs_test_done",
      totalCents: 1000,
      items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }],
    });
    vi.spyOn(stripe.checkout.sessions, "retrieve").mockResolvedValue({ id: "cs_test_done", status: "complete", url: null, expires_at: 1 } as never);
    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN }))).toBe("checkout_already_completed");
  });

  it("wirft total_mismatch vor dem Stripe-Aufruf", async () => {
    // Positionen unrabattiert gespeichert, Bestellsumme aber rabattiert.
    const order = await seedOrder({ totalCents: 1500, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    const create = vi.spyOn(stripe.checkout.sessions, "create");
    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN }))).toBe("total_mismatch");
    expect(create).not.toHaveBeenCalled();
  });

  it("lehnt falsches Token, fremde Status und unbekannte Bestellungen ab", async () => {
    const create = vi.spyOn(stripe.checkout.sessions, "create");
    const order = await seedOrder({ totalCents: 1000, items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] });
    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: "falsches-token-0123456789" }))).toBe("invalid_access_token");
    const paid = await seedOrder({ status: "paid", totalCents: 1000, items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] });
    expect(await codeOf(createCheckoutSession({ orderId: paid.id, accessToken: ACCESS_TOKEN }))).toBe("order_not_payable");
    expect(await codeOf(createCheckoutSession({ orderId: randomUUID(), accessToken: ACCESS_TOKEN }))).toBe("order_not_found");
    expect(await codeOf(createCheckoutSession({ orderId: "keine-uuid", accessToken: ACCESS_TOKEN }))).toBe("invalid_input");
    expect(create).not.toHaveBeenCalled();
  });

  it("uebersetzt Stripe-Fehler in einen stabilen Code", async () => {
    const order = await seedOrder({ totalCents: 1000, items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] });
    // Kein Mock: der gesperrte HTTP-Client laesst den SDK-Aufruf scheitern.
    expect(await codeOf(createCheckoutSession({ orderId: order.id, accessToken: ACCESS_TOKEN }))).toBe("stripe_error");
  });
});

describe("handleWebhook", () => {
  it("lehnt fehlende und falsche Signaturen ab", async () => {
    const { payload, header } = signedEvent("checkout.session.completed", sessionObject({}));
    expect(await codeOf(handleWebhook(payload, null))).toBe("invalid_signature");
    expect(await codeOf(handleWebhook(payload, "t=1,v1=deadbeef"))).toBe("invalid_signature");
    // Veraenderter Inhalt bei gueltigem Header.
    expect(await codeOf(handleWebhook(payload.replace("checkout.session.completed", "checkout.session.expired"), header))).toBe("invalid_signature");
    // Mit anderem Geheimnis signiert.
    const foreign = stripe.webhooks.generateTestHeaderString({ payload, secret: ["whsec", "anderes"].join("_") });
    expect(await codeOf(handleWebhook(payload, foreign))).toBe("invalid_signature");
    expect(markOrderPaid).not.toHaveBeenCalled();
    const db = await getDb();
    expect((await db.select().from(stripeEvents)).length).toBe(0);
  });

  it("meldet ein fehlendes Webhook-Geheimnis", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "";
    expect(await codeOf(handleWebhook("{}", "t=1,v1=x"))).toBe("stripe_webhook_not_configured");
  });

  it("markiert die Bestellung bei checkout.session.completed als bezahlt und verarbeitet Duplikate nicht erneut", async () => {
    markOrderPaidWritesPayment();
    const order = await seedOrder({ totalCents: 4990, items: [{ name: "A", quantity: 1, unitGrossCents: 4990, grossCents: 4990 }] });
    const retrievePi = vi.spyOn(stripe.paymentIntents, "retrieve").mockResolvedValue({
      id: "pi_paid_1",
      amount_received: 4990,
      currency: "eur",
      latest_charge: { id: "ch_paid_1", payment_method_details: { type: "card" } },
    } as never);
    const { payload, header } = signedEvent(
      "checkout.session.completed",
      sessionObject({ metadata: { orderId: order.id, orderNumber: order.number }, client_reference_id: order.id, payment_intent: "pi_paid_1", amount_total: 4990 }),
      { id: "evt_paid_1" },
    );

    expect(await handleWebhook(payload, header)).toEqual({ handled: true, type: "checkout.session.completed" });
    expect(retrievePi).toHaveBeenCalledWith("pi_paid_1", { expand: ["latest_charge"] });
    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    expect(markOrderPaid).toHaveBeenCalledWith({
      orderId: order.id,
      stripePaymentIntentId: "pi_paid_1",
      stripeChargeId: "ch_paid_1",
      amountCents: 4990,
      method: "card",
      livemode: false,
    });
    const db = await getDb();
    const [payment] = await db.select().from(payments).where(eq(payments.stripePaymentIntentId, "pi_paid_1"));
    expect(enqueueJob).toHaveBeenCalledWith("payments.sync_fee", { paymentId: payment?.id }, { dedupeKey: `payments.sync_fee:${payment?.id}` });
    expect(audit).not.toHaveBeenCalled();

    // Zweite Zustellung desselben Events.
    expect(await handleWebhook(payload, header)).toEqual({ handled: false, type: "checkout.session.completed" });
    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    const [stored] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, "evt_paid_1"));
    expect(stored?.processedAt).toBeInstanceOf(Date);
    expect(stored?.error).toBeNull();
  });

  it("speichert Fehler, wirft und verarbeitet die naechste Zustellung erneut", async () => {
    const order = await seedOrder({ totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    vi.spyOn(stripe.paymentIntents, "retrieve").mockResolvedValue({ id: "pi_retry", amount_received: 2000, currency: "eur", latest_charge: "ch_retry" } as never);
    vi.mocked(markOrderPaid).mockRejectedValueOnce(new Error("Datenbank nicht erreichbar"));
    const { payload, header } = signedEvent(
      "checkout.session.completed",
      sessionObject({ metadata: { orderId: order.id }, payment_intent: "pi_retry", amount_total: 2000 }),
      { id: "evt_retry_1" },
    );

    await expect(handleWebhook(payload, header)).rejects.toThrow("Datenbank nicht erreichbar");
    const db = await getDb();
    let [stored] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, "evt_retry_1"));
    expect(stored?.processedAt).toBeNull();
    expect(stored?.error).toBe("Datenbank nicht erreichbar");

    expect(await handleWebhook(payload, header)).toEqual({ handled: true, type: "checkout.session.completed" });
    expect(markOrderPaid).toHaveBeenCalledTimes(2);
    expect(vi.mocked(markOrderPaid).mock.calls[1]?.[0]).toMatchObject({ stripeChargeId: "ch_retry", method: null });
    [stored] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, "evt_retry_1"));
    expect(stored?.processedAt).toBeInstanceOf(Date);
    expect(stored?.error).toBeNull();
  });

  it("wartet bei unbezahlter Session (verzoegerte Zahlart) auf async_payment_succeeded", async () => {
    const order = await seedOrder({ totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    const session = sessionObject({ metadata: { orderId: order.id }, payment_intent: "pi_sepa", amount_total: 2000, payment_status: "unpaid" });
    const first = signedEvent("checkout.session.completed", session);
    expect((await handleWebhook(first.payload, first.header)).handled).toBe(true);
    expect(markOrderPaid).not.toHaveBeenCalled();

    vi.spyOn(stripe.paymentIntents, "retrieve").mockResolvedValue({
      id: "pi_sepa",
      amount_received: 2000,
      currency: "eur",
      latest_charge: { id: "ch_sepa", payment_method_details: { type: "sepa_debit" } },
    } as never);
    const second = signedEvent("checkout.session.async_payment_succeeded", { ...session, payment_status: "paid" });
    expect((await handleWebhook(second.payload, second.header)).handled).toBe(true);
    expect(markOrderPaid).toHaveBeenCalledWith(expect.objectContaining({ orderId: order.id, method: "sepa_debit", stripePaymentIntentId: "pi_sepa" }));
  });

  it("meldet eine Betragsabweichung an den Betreiber", async () => {
    await updateSettings({ shop: { supportEmail: "betrieb@example.com" } });
    const order = await seedOrder({ totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    vi.spyOn(stripe.paymentIntents, "retrieve").mockResolvedValue({ id: "pi_diff", amount_received: 1900, currency: "eur", latest_charge: "ch_diff" } as never);
    const { payload, header } = signedEvent("checkout.session.completed", sessionObject({ metadata: { orderId: order.id }, payment_intent: "pi_diff", amount_total: 1900 }));
    await handleWebhook(payload, header);
    expect(markOrderPaid).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 1900 }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "payment.amount_mismatch", entityId: order.id }));
    expect(enqueueJob).toHaveBeenCalledWith(
      "email.send",
      expect.objectContaining({ to: "betrieb@example.com", template: "admin_alert", data: expect.objectContaining({ kind: "payment_amount_mismatch", expectedCents: 2000, paidCents: 1900 }) }),
      expect.objectContaining({ dedupeKey: expect.stringContaining("alert:payment_amount_mismatch:") }),
    );
  });

  it("storniert bei abgelaufener oder fehlgeschlagener Session, aber nicht fuer eine ueberholte Session", async () => {
    const order = await seedOrder({ sessionId: "cs_test_current", totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });

    const stale = signedEvent("checkout.session.expired", sessionObject({ id: "cs_test_stale", status: "expired", payment_status: "unpaid", metadata: { orderId: order.id } }));
    expect((await handleWebhook(stale.payload, stale.header)).handled).toBe(true);
    expect(cancelUnpaidOrder).not.toHaveBeenCalled();

    const current = signedEvent("checkout.session.expired", sessionObject({ id: "cs_test_current", status: "expired", payment_status: "unpaid", metadata: { orderId: order.id } }));
    expect((await handleWebhook(current.payload, current.header)).handled).toBe(true);
    expect(cancelUnpaidOrder).toHaveBeenCalledWith(order.id, "stripe_session_expired");

    const failed = signedEvent("checkout.session.async_payment_failed", sessionObject({ id: "cs_test_current", payment_status: "unpaid", metadata: { orderId: order.id } }));
    await handleWebhook(failed.payload, failed.header);
    expect(cancelUnpaidOrder).toHaveBeenCalledWith(order.id, "stripe_async_payment_failed");

    // Bereits bezahlte Bestellung wird nie storniert.
    vi.mocked(cancelUnpaidOrder).mockClear();
    const paid = await seedOrder({ status: "paid", sessionId: "cs_test_paid", totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    const late = signedEvent("checkout.session.expired", sessionObject({ id: "cs_test_paid", status: "expired", payment_status: "unpaid", metadata: { orderId: paid.id } }));
    await handleWebhook(late.payload, late.header);
    expect(cancelUnpaidOrder).not.toHaveBeenCalled();
  });

  it("markiert unbekannte Typen und fremde Sessions als verarbeitet (handled:false)", async () => {
    const unknown = signedEvent("customer.created", { id: "cus_1", object: "customer" }, { id: "evt_unknown_1" });
    expect(await handleWebhook(unknown.payload, unknown.header)).toEqual({ handled: false, type: "customer.created" });
    const db = await getDb();
    const [stored] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, "evt_unknown_1"));
    expect(stored?.processedAt).toBeInstanceOf(Date);

    const foreign = signedEvent("checkout.session.completed", sessionObject({ metadata: { orderId: randomUUID() }, payment_intent: "pi_foreign" }));
    expect((await handleWebhook(foreign.payload, foreign.header)).handled).toBe(false);
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it("ignoriert Live-Events im Testmodus", async () => {
    const order = await seedOrder({ totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    const { payload, header } = signedEvent(
      "checkout.session.completed",
      sessionObject({ metadata: { orderId: order.id }, payment_intent: "pi_live", amount_total: 2000 }),
      { id: "evt_live_1", livemode: true },
    );
    expect((await handleWebhook(payload, header)).handled).toBe(false);
    expect(markOrderPaid).not.toHaveBeenCalled();
    const db = await getDb();
    const [stored] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, "evt_live_1"));
    expect(stored?.error).toBe("livemode_mismatch");
  });

  it("schliesst eine eigene Erstattung bei refund.updated ab (auch wenn die Stripe-ID noch fehlt)", async () => {
    const { order, payment } = await seedPaidOrder(5000);
    const db = await getDb();
    const [own] = await db.insert(refunds).values({ orderId: order.id, paymentId: payment.id, amountCents: 1500, status: "pending" }).returning();
    const refund = {
      id: "re_own_1",
      object: "refund",
      amount: 1500,
      status: "succeeded",
      charge: payment.stripeChargeId,
      payment_intent: payment.stripePaymentIntentId,
      metadata: { refundId: own?.id },
      reason: null,
    };
    const first = signedEvent("refund.updated", refund);
    expect((await handleWebhook(first.payload, first.header)).handled).toBe(true);
    const [stored] = await db.select().from(refunds).where(eq(refunds.id, own?.id ?? ""));
    expect(stored).toMatchObject({ status: "succeeded", stripeRefundId: "re_own_1", amountCents: 1500 });
    expect(onRefundSucceeded).toHaveBeenCalledWith(own?.id);

    // Ein weiteres Event zur selben Erstattung legt keine zweite Zeile an.
    const second = signedEvent("refund.created", refund);
    await handleWebhook(second.payload, second.header);
    expect((await db.select().from(refunds).where(eq(refunds.orderId, order.id))).length).toBe(1);
  });

  it("legt im Dashboard ausgeloeste Erstattungen bei charge.refunded an", async () => {
    const { order, payment } = await seedPaidOrder(5000);
    const list = vi.spyOn(stripe.refunds, "list").mockReturnValue(
      asyncList([
        { id: "re_dash_1", amount: 700, status: "succeeded", charge: payment.stripeChargeId, payment_intent: payment.stripePaymentIntentId, metadata: {}, reason: "requested_by_customer" },
        { id: "re_dash_2", amount: 300, status: "pending", charge: payment.stripeChargeId, payment_intent: payment.stripePaymentIntentId, metadata: {}, reason: null },
      ]) as never,
    );
    const { payload, header } = signedEvent("charge.refunded", { id: payment.stripeChargeId, object: "charge", payment_intent: payment.stripePaymentIntentId });
    expect((await handleWebhook(payload, header)).handled).toBe(true);
    expect(list).toHaveBeenCalledWith({ charge: payment.stripeChargeId, limit: 100 });

    const db = await getDb();
    const rows = await db.select().from(refunds).where(eq(refunds.orderId, order.id));
    expect(rows.length).toBe(2);
    const succeeded = rows.find((r) => r.stripeRefundId === "re_dash_1");
    expect(succeeded).toMatchObject({ status: "succeeded", amountCents: 700, paymentId: payment.id, reason: "requested_by_customer" });
    expect(rows.find((r) => r.stripeRefundId === "re_dash_2")).toMatchObject({ status: "pending", reason: "stripe_dashboard" });
    expect(onRefundSucceeded).toHaveBeenCalledTimes(1);
    expect(onRefundSucceeded).toHaveBeenCalledWith(succeeded?.id);
  });

  it("setzt fehlgeschlagene Erstattungen auf failed und benachrichtigt den Betreiber einmal", async () => {
    await updateSettings({ shop: { supportEmail: "betrieb@example.com" } });
    const { order, payment } = await seedPaidOrder(5000);
    const db = await getDb();
    const [own] = await db.insert(refunds).values({ orderId: order.id, paymentId: payment.id, amountCents: 1000, status: "pending", stripeRefundId: "re_fail_1" }).returning();
    const refund = { id: "re_fail_1", object: "refund", amount: 1000, status: "failed", failure_reason: "insufficient_funds", charge: payment.stripeChargeId, payment_intent: payment.stripePaymentIntentId, metadata: {} };

    const first = signedEvent("refund.failed", refund);
    expect((await handleWebhook(first.payload, first.header)).handled).toBe(true);
    const [stored] = await db.select().from(refunds).where(eq(refunds.id, own?.id ?? ""));
    expect(stored?.status).toBe("failed");
    expect(onRefundSucceeded).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "refund.failed", entityId: order.id }));
    expect(enqueueJob).toHaveBeenCalledTimes(1);
    expect(enqueueJob).toHaveBeenCalledWith(
      "email.send",
      expect.objectContaining({ template: "admin_alert", to: "betrieb@example.com", data: expect.objectContaining({ kind: "refund_failed", failureReason: "insufficient_funds" }) }),
      { dedupeKey: `alert:refund_failed:${own?.id}` },
    );

    const second = signedEvent("refund.updated", refund);
    await handleWebhook(second.payload, second.header);
    expect(enqueueJob).toHaveBeenCalledTimes(1);
  });

  it("protokolliert Zahlungsanfechtungen und benachrichtigt den Betreiber", async () => {
    await updateSettings({ shop: { supportEmail: "betrieb@example.com" } });
    const { order, payment } = await seedPaidOrder(5000);
    const { payload, header } = signedEvent("charge.dispute.created", {
      id: "dp_1",
      object: "dispute",
      amount: 5000,
      currency: "eur",
      reason: "fraudulent",
      status: "needs_response",
      charge: payment.stripeChargeId,
      payment_intent: payment.stripePaymentIntentId,
      evidence_details: { due_by: 1_800_000_000 },
    });
    expect((await handleWebhook(payload, header)).handled).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment.dispute_created", entity: "order", entityId: order.id, data: expect.objectContaining({ disputeId: "dp_1", amountCents: 5000 }) }),
    );
    expect(enqueueJob).toHaveBeenCalledWith(
      "email.send",
      expect.objectContaining({ template: "admin_alert", entity: "order", entityId: order.id }),
      { dedupeKey: "alert:dispute_created:dp_1" },
    );
  });
});

describe("refundOrder", () => {
  it("legt die Erstattung an und ruft Stripe mit Idempotency-Key auf", async () => {
    const { order, payment } = await seedPaidOrder(5000);
    const actorId = randomUUID();
    const create = vi.spyOn(stripe.refunds, "create").mockResolvedValue({ id: "re_new_1", status: "pending" } as never);

    const { refundId } = await refundOrder({ orderId: order.id, amountCents: 2000, reason: "requested_by_customer", actorId });
    const db = await getDb();
    const [row] = await db.select().from(refunds).where(eq(refunds.id, refundId));
    expect(row).toMatchObject({ orderId: order.id, paymentId: payment.id, amountCents: 2000, status: "pending", stripeRefundId: "re_new_1", createdBy: actorId });
    expect(create).toHaveBeenCalledWith(
      {
        payment_intent: payment.stripePaymentIntentId,
        amount: 2000,
        reason: "requested_by_customer",
        metadata: { refundId, orderId: order.id, orderNumber: order.number, note: "requested_by_customer" },
      },
      { idempotencyKey: `refund:${refundId}` },
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "refund.requested", entity: "order", entityId: order.id, data: expect.objectContaining({ refundId, amountCents: 2000, actorId, stripeRefundId: "re_new_1" }) }),
    );
    // Der Abschluss erfolgt erst ueber den Webhook.
    expect(onRefundSucceeded).not.toHaveBeenCalled();
  });

  it("uebergibt Freitextgruende nur als Metadaten", async () => {
    const { order } = await seedPaidOrder(5000);
    const create = vi.spyOn(stripe.refunds, "create").mockResolvedValue({ id: "re_note_1", status: "pending" } as never);
    await refundOrder({ orderId: order.id, amountCents: 100, reason: "Ware beschaedigt" });
    const params = create.mock.calls[0]?.[0] as Stripe.RefundCreateParams;
    expect(params.reason).toBeUndefined();
    expect(params.metadata).toMatchObject({ note: "Ware beschaedigt" });
  });

  it("haelt die Erstattungsgrenzen ein", async () => {
    const { order } = await seedPaidOrder(5000);
    let counter = 0;
    const create = vi.spyOn(stripe.refunds, "create").mockImplementation((async () => ({ id: `re_limit_${++counter}`, status: "pending" })) as never);

    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 0 }))).toBe("invalid_input");
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: -100 }))).toBe("invalid_input");
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 10.5 }))).toBe("invalid_input");
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 5001 }))).toBe("refund_exceeds_paid");
    expect(create).not.toHaveBeenCalled();

    await refundOrder({ orderId: order.id, amountCents: 3000 });
    // Offene Erstattungen zaehlen mit: nur noch 20,00 EUR erstattbar.
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 2001 }))).toBe("refund_exceeds_paid");
    await refundOrder({ orderId: order.id, amountCents: 2000 });
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 1 }))).toBe("refund_exceeds_paid");
    expect(create).toHaveBeenCalledTimes(2);

    const db = await getDb();
    const rows = await db.select().from(refunds).where(eq(refunds.orderId, order.id));
    expect(rows.reduce((sum, r) => sum + r.amountCents, 0)).toBe(5000);
  });

  it("erstattet die Hauptzahlung statt einer juengeren Doppelzahlung; die Doppelzahlung nur auf ausdrueckliche Angabe", async () => {
    const { order, payment } = await seedPaidOrder(5000);
    const db = await getDb();
    await db.update(orders).set({ stripePaymentIntentId: payment.stripePaymentIntentId }).where(eq(orders.id, order.id));
    const [duplicate] = await db
      .insert(payments)
      .values({ orderId: order.id, stripePaymentIntentId: "pi_duplicate", stripeChargeId: "ch_duplicate", amountCents: 5000, status: "succeeded", createdAt: new Date(Date.now() + 1000) })
      .returning();
    let counter = 0;
    const create = vi.spyOn(stripe.refunds, "create").mockImplementation((async () => ({ id: `re_main_${++counter}`, status: "pending" })) as never);

    // Ohne Angabe: Hauptzahlung, deren Grenze unabhaengig von der Doppelzahlung gilt.
    const first = await refundOrder({ orderId: order.id, amountCents: 3000 });
    expect((create.mock.calls[0]?.[0] as Stripe.RefundCreateParams).payment_intent).toBe(payment.stripePaymentIntentId);
    expect((await db.select().from(refunds).where(eq(refunds.id, first.refundId)))[0]?.paymentId).toBe(payment.id);
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 2001 }))).toBe("refund_exceeds_paid");

    // Doppelzahlung ausdruecklich: eigene Grenze (5000), eigener PaymentIntent.
    const dup = await refundOrder({ orderId: order.id, amountCents: 5000, paymentId: duplicate!.id, reason: "duplicate" });
    expect((create.mock.calls[1]?.[0] as Stripe.RefundCreateParams)).toMatchObject({ payment_intent: "pi_duplicate", amount: 5000, reason: "duplicate" });
    expect((await db.select().from(refunds).where(eq(refunds.id, dup.refundId)))[0]?.paymentId).toBe(duplicate!.id);
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 1, paymentId: duplicate!.id }))).toBe("refund_exceeds_paid");
    // Die Hauptzahlung bleibt davon unberuehrt erstattbar.
    await refundOrder({ orderId: order.id, amountCents: 2000 });
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 1, paymentId: randomUUID() }))).toBe("payment_not_found");
  });

  it("beruecksichtigt bereits verbuchte Erstattungen der Bestellung", async () => {
    const { order } = await seedPaidOrder(5000);
    const db = await getDb();
    await db.update(orders).set({ refundedCents: 4500 }).where(eq(orders.id, order.id));
    vi.spyOn(stripe.refunds, "create").mockResolvedValue({ id: "re_rest_1", status: "pending" } as never);
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 501 }))).toBe("refund_exceeds_paid");
    await refundOrder({ orderId: order.id, amountCents: 500 });
  });

  it("markiert die Erstattung bei Stripe-Fehler als failed und gibt den Betrag wieder frei", async () => {
    const { order } = await seedPaidOrder(5000);
    const create = vi.spyOn(stripe.refunds, "create").mockRejectedValueOnce(new Error("Stripe nicht erreichbar"));
    expect(await codeOf(refundOrder({ orderId: order.id, amountCents: 5000 }))).toBe("stripe_refund_failed");
    const db = await getDb();
    const rows = await db.select().from(refunds).where(eq(refunds.orderId, order.id));
    expect(rows.map((r) => r.status)).toEqual(["failed"]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "refund.request_failed" }));

    create.mockResolvedValue({ id: "re_again_1", status: "pending" } as never);
    await refundOrder({ orderId: order.id, amountCents: 5000 });
  });

  it("lehnt unbezahlte und unbekannte Bestellungen ab", async () => {
    const create = vi.spyOn(stripe.refunds, "create");
    const unpaid = await seedOrder({ totalCents: 1000, items: [{ name: "A", quantity: 1, unitGrossCents: 1000, grossCents: 1000 }] });
    expect(await codeOf(refundOrder({ orderId: unpaid.id, amountCents: 100 }))).toBe("order_not_paid");
    expect(await codeOf(refundOrder({ orderId: randomUUID(), amountCents: 100 }))).toBe("order_not_found");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("syncPaymentFee", () => {
  it("wirft, solange die Balance-Transaktion fehlt", async () => {
    const { payment } = await seedPaidOrder(5000);
    vi.spyOn(stripe.charges, "retrieve").mockResolvedValue({ id: payment.stripeChargeId, balance_transaction: null } as never);
    expect(await codeOf(syncPaymentFee(payment.id))).toBe("balance_transaction_pending");
    expect(recordLedgerEntry).not.toHaveBeenCalled();
    const db = await getDb();
    const [stored] = await db.select().from(payments).where(eq(payments.id, payment.id));
    expect(stored?.feeCents).toBeNull();
  });

  it("speichert die Gebuehr und verbucht sie negativ im Journal", async () => {
    const { order, payment } = await seedPaidOrder(5000);
    const retrieve = vi.spyOn(stripe.charges, "retrieve").mockResolvedValue({
      id: payment.stripeChargeId,
      balance_transaction: { id: "txn_fee_1", fee: 170, currency: "eur", created: 1_772_000_000 },
    } as never);
    await syncPaymentFee(payment.id);
    expect(retrieve).toHaveBeenCalledWith(payment.stripeChargeId, { expand: ["balance_transaction"] });
    const db = await getDb();
    const [stored] = await db.select().from(payments).where(eq(payments.id, payment.id));
    expect(stored).toMatchObject({ feeCents: 170, stripeBalanceTransactionId: "txn_fee_1" });
    expect(recordLedgerEntry).toHaveBeenCalledWith(
      {
        date: new Date(1_772_000_000 * 1000),
        type: "stripe_fee",
        description: `Stripe-Gebuehr ${order.number}`,
        amountCents: -170,
        orderId: order.id,
        paymentId: payment.id,
        dedupeKey: `stripe_fee:${payment.id}`,
      },
      expect.anything(),
    );
  });

  it("bucht die Gebuehr in der offenen Periode, wenn der Monat der Belastung schon gesperrt ist", async () => {
    const { order, payment } = await seedPaidOrder(5000);
    const db = await getDb();
    // 1_740_787_800 = 2025-03-01 00:10 UTC = 01:10 in Rom -> Periode 2025-03.
    await db.insert(accountingPeriods).values({ year: 2025, month: 3, lockedAt: new Date() });
    vi.spyOn(stripe.charges, "retrieve").mockResolvedValue({
      id: payment.stripeChargeId,
      balance_transaction: { id: "txn_fee_locked", fee: 120, currency: "eur", created: 1_740_787_800 },
    } as never);
    const before = Date.now();
    await syncPaymentFee(payment.id);
    const call = vi.mocked(recordLedgerEntry).mock.calls[0]?.[0];
    expect(call).toMatchObject({
      type: "stripe_fee",
      amountCents: -120,
      description: `Stripe-Gebuehr ${order.number} (Belastung vom 2025-03-01, Periode bereits gesperrt)`,
      dedupeKey: `stripe_fee:${payment.id}`,
    });
    expect(call?.date.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("setzt feeCents nicht, wenn die Journalbuchung scheitert (gemeinsame Transaktion)", async () => {
    const { payment } = await seedPaidOrder(5000);
    vi.spyOn(stripe.charges, "retrieve").mockResolvedValue({
      id: payment.stripeChargeId,
      balance_transaction: { id: "txn_fee_fail", fee: 150, currency: "eur", created: 1_772_000_000 },
    } as never);
    vi.mocked(recordLedgerEntry).mockRejectedValueOnce(new DomainError("period_locked", "gesperrt"));
    expect(await codeOf(syncPaymentFee(payment.id))).toBe("period_locked");
    const db = await getDb();
    const [stored] = await db.select().from(payments).where(eq(payments.id, payment.id));
    expect(stored?.feeCents).toBeNull();
    expect(stored?.stripeBalanceTransactionId).toBeNull();
  });

  it("laedt die Belastung ueber den PaymentIntent, wenn keine Charge-ID gespeichert ist", async () => {
    const { payment } = await seedPaidOrder(5000);
    const db = await getDb();
    await db.update(payments).set({ stripeChargeId: null }).where(eq(payments.id, payment.id));
    const retrieve = vi.spyOn(stripe.paymentIntents, "retrieve").mockResolvedValue({
      id: payment.stripePaymentIntentId,
      latest_charge: { id: "ch_via_pi", balance_transaction: { id: "txn_fee_2", fee: 95, currency: "eur", created: 1_772_000_000 } },
    } as never);
    await syncPaymentFee(payment.id);
    expect(retrieve).toHaveBeenCalledWith(payment.stripePaymentIntentId, { expand: ["latest_charge.balance_transaction"] });
    const [stored] = await db.select().from(payments).where(eq(payments.id, payment.id));
    expect(stored).toMatchObject({ feeCents: 95, stripeChargeId: "ch_via_pi", stripeBalanceTransactionId: "txn_fee_2" });
  });

  it("meldet unbekannte Zahlungen", async () => {
    expect(await codeOf(syncPaymentFee(randomUUID()))).toBe("payment_not_found");
  });
});

describe("getStripeStatus", () => {
  it("liefert Modus und Kontodaten", async () => {
    vi.spyOn(stripe.accounts, "retrieveCurrent").mockResolvedValue({
      id: "acct_unit",
      country: "IT",
      default_currency: "eur",
      charges_enabled: true,
      payouts_enabled: false,
      details_submitted: true,
    } as never);
    expect(await getStripeStatus()).toEqual({
      mode: "test",
      configured: true,
      keyKind: "test",
      liveKeyBlocked: false,
      liveModeConfirmed: false,
      webhookSecretSet: true,
      account: { id: "acct_unit", country: "IT", defaultCurrency: "eur", chargesEnabled: true, payoutsEnabled: false, detailsSubmitted: true },
      accountError: null,
    });
  });

  it("faengt Fehler des Kontoabrufs ab", async () => {
    const status = await getStripeStatus();
    expect(status.account).toBeNull();
    expect(status.accountError).toBeTruthy();
  });

  it("zeigt einen gesperrten Live-Schluessel an, ohne Stripe aufzurufen", async () => {
    process.env.STRIPE_SECRET_KEY = LIVE_KEY;
    process.env.STRIPE_WEBHOOK_SECRET = "";
    const retrieve = vi.spyOn(stripe.accounts, "retrieveCurrent");
    expect(await getStripeStatus()).toMatchObject({ mode: "unconfigured", configured: false, keyKind: "live", liveKeyBlocked: true, webhookSecretSet: false, account: null });
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe("Webhook-Route", () => {
  const request = (body: string, signature?: string) =>
    new Request("https://shop.example.com/api/stripe/webhook", {
      method: "POST",
      body,
      headers: signature ? { "stripe-signature": signature } : {},
    });

  it("antwortet 400 bei ungueltiger Signatur", async () => {
    const response = await POST(request("{}", "t=1,v1=deadbeef"));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_signature" });
    expect((await POST(request("{}"))).status).toBe(400);
  });

  it("antwortet 200 bei verarbeitetem Event", async () => {
    const { payload, header } = signedEvent("customer.created", { id: "cus_route", object: "customer" });
    const response = await POST(request(payload, header));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
  });

  it("antwortet 500 ohne Details bei Verarbeitungsfehler", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const order = await seedOrder({ totalCents: 2000, items: [{ name: "A", quantity: 1, unitGrossCents: 2000, grossCents: 2000 }] });
    vi.spyOn(stripe.paymentIntents, "retrieve").mockResolvedValue({ id: "pi_route", amount_received: 2000, currency: "eur", latest_charge: "ch_route" } as never);
    vi.mocked(markOrderPaid).mockRejectedValueOnce(new Error("geheimes internes Detail"));
    const { payload, header } = signedEvent("checkout.session.completed", sessionObject({ metadata: { orderId: order.id }, payment_intent: "pi_route", amount_total: 2000 }));
    const response = await POST(request(payload, header));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("geheimes");
    expect(JSON.parse(text)).toEqual({ error: "processing_failed" });
    expect(errorLog).toHaveBeenCalled();
  });
});
