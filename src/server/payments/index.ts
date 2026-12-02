import "server-only";
import Stripe from "stripe";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orderItems, orders, payments, refunds, stripeEvents } from "@/db/schema";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";
import { env } from "@/lib/env";
import { DomainError, type PaymentsModule } from "@/server/contracts";
import { ledgerDateInOpenPeriod, recordLedgerEntry } from "@/server/accounting";
import { audit, hashToken } from "@/server/auth";
import { enqueueJob } from "@/server/jobs";
import { sanitizeErrorText } from "@/server/shared/sanitize";
import { cancelUnpaidOrder, markOrderPaid, onRefundSucceeded } from "@/server/orders";
import { getSettings } from "@/server/settings";
import {
  getStripe,
  isLiveModeConfirmed,
  isStripeConfigured,
  setStripeClientForTesting,
  stripeKeyKind,
  stripeMode,
  webhookSecret,
} from "./client";
import { buildCheckoutLines, computeExpiresAt } from "./line-items";

export { isStripeConfigured, stripeMode, setStripeClientForTesting, getStripe };

type OrderRow = typeof orders.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
type RefundRow = typeof refunds.$inferSelect;

const uuidSchema = z.uuid();

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new DomainError("invalid_input", "Ungueltige Eingabe.", { issues: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
  }
  return result.data;
}

/** ID aus einem Stripe-Feld, das entweder die ID oder das expandierte Objekt enthaelt. */
function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Stripe-Fehler in einen fachlichen Fehler mit stabilem Code uebersetzen. */
function toDomainError(code: string, error: unknown): DomainError {
  if (error instanceof DomainError) return error;
  if (error instanceof Stripe.errors.StripeError) {
    return new DomainError(code, error.message, { stripeType: error.type, stripeCode: error.code ?? null, requestId: error.requestId ?? null });
  }
  return new DomainError(code, errorMessage(error));
}

/** Benachrichtigung an den Betreiber ueber die Job-Warteschlange (admin_alert). Ohne hinterlegte Adresse nur Audit-Eintrag durch den Aufrufer. */
async function alertAdmin(kind: string, entity: string, entityId: string, data: Record<string, unknown>, dedupeKey: string): Promise<void> {
  const settings = await getSettings();
  const to = settings.shop.supportEmail.trim() || settings.company.email.trim();
  if (to === "") return;
  await enqueueJob(
    "email.send",
    { to, template: "admin_alert", locale: settings.shop.defaultLocale, data: { kind, ...data }, entity, entityId },
    { dedupeKey },
  );
}

/* ------------------------------------------------------------------ */
/* Checkout-Session                                                    */
/* ------------------------------------------------------------------ */

const checkoutInputSchema = z.object({
  orderId: uuidSchema,
  accessToken: z.string().min(16).max(512),
});

export async function createCheckoutSession(input: { orderId: string; accessToken: string }): Promise<{ url: string; sessionId: string }> {
  const { orderId, accessToken } = parseInput(checkoutInputSchema, input);
  const stripe = getStripe();
  const db = await getDb();

  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden.", { orderId });
  if (hashToken(accessToken) !== order.accessTokenHash) {
    throw new DomainError("invalid_access_token", "Zugriffstoken passt nicht zur Bestellung.");
  }
  if (order.status !== "pending_payment") {
    throw new DomainError("order_not_payable", "Bestellung wartet nicht auf Zahlung.", { status: order.status });
  }
  if (order.currency.toUpperCase() !== "EUR") {
    throw new DomainError("unsupported_currency", "Nur EUR wird unterstuetzt.", { currency: order.currency });
  }

  // Offene Session wiederverwenden; eine kurz vor Ablauf stehende offene Session wird vorher geschlossen,
  // damit zu keiner Zeit zwei zahlbare Sessions fuer dieselbe Bestellung existieren.
  if (order.stripeCheckoutSessionId) {
    let existing: Stripe.Checkout.Session;
    try {
      existing = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
    } catch (error) {
      throw toDomainError("stripe_error", error);
    }
    if (isSessionPaid(existing)) {
      throw new DomainError("checkout_already_completed", "Die Zahlung wurde bereits abgeschlossen und wird verarbeitet.");
    }
    if (existing.status === "open") {
      const stillValid = existing.expires_at * 1000 > Date.now() + 60_000;
      if (existing.url && stillValid) {
        return { url: existing.url, sessionId: existing.id };
      }
      await expireOpenSession(stripe, existing.id);
    }
  }

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.position), asc(orderItems.id));
  const locale: Locale = isLocale(order.locale) ? order.locale : DEFAULT_LOCALE;
  // Wirft total_mismatch, wenn die Positionen nicht exakt die Bestellsumme ergeben.
  const lines = buildCheckoutLines({
    totalCents: order.totalCents,
    shippingNetCents: order.shippingNetCents,
    taxCents: order.taxCents,
    shippingMethodName: order.shippingMethodName,
    locale,
    items: items.map((i) => ({
      name: i.name,
      variantTitle: i.variantTitle,
      quantity: i.quantity,
      unitGrossCents: i.unitGrossCents,
      grossCents: i.grossCents,
    })),
  });

  const settings = await getSettings();
  const expiresAt = computeExpiresAt(order.createdAt, settings.shop.unpaidOrderTimeoutMinutes);
  const appUrl = env().APP_URL.replace(/\/+$/, "");
  const metadata = { orderId: order.id, orderNumber: order.number };
  const numberInPath = encodeURIComponent(order.number);

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    line_items: lines.map((line) => ({
      quantity: line.quantity,
      price_data: {
        currency: "eur",
        unit_amount: line.unitAmountCents,
        product_data: { name: line.name },
      },
    })),
    // Die Steuer rechnet das eigene Steuermodul; die Betraege sind Endpreise.
    automatic_tax: { enabled: false },
    customer_email: order.email,
    locale,
    client_reference_id: order.id,
    metadata,
    payment_intent_data: { metadata },
    success_url: `${appUrl}/${locale}/order/${numberInPath}?token=${encodeURIComponent(accessToken)}&paid=1`,
    cancel_url: `${appUrl}/${locale}/checkout?cancelled=${numberInPath}`,
    expires_at: expiresAt,
  };

  // Gleicher Schluessel = gleiche Parameter: Vorgaenger-Session und Ablaufzeit gehen in den Schluessel ein.
  const idempotencyKey = `checkout:${order.id}:${order.stripeCheckoutSessionId ?? "first"}:${expiresAt}`;
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(params, { idempotencyKey });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeIdempotencyError) {
      throw new DomainError("checkout_in_progress", "Fuer diese Bestellung wird bereits eine Zahlungssitzung erstellt.");
    }
    throw toDomainError("stripe_error", error);
  }
  if (!session.url) throw new DomainError("stripe_session_without_url", "Stripe hat keine Checkout-URL geliefert.", { sessionId: session.id });

  await db
    .update(orders)
    .set({ stripeCheckoutSessionId: session.id, updatedAt: new Date() })
    .where(and(eq(orders.id, order.id), eq(orders.status, "pending_payment")));

  return { url: session.url, sessionId: session.id };
}

/** true, wenn die Session bezahlt bzw. ohne Zahlung abgeschlossen wurde (der Webhook verbucht sie). */
function isSessionPaid(session: Stripe.Checkout.Session): boolean {
  return session.status === "complete" || session.payment_status === "paid";
}

/**
 * Schliesst eine noch offene Session, bevor eine neue angelegt wird. Wird sie zwischen Abruf und
 * Schliessen bezahlt, gilt die Zahlung: DomainError("checkout_already_completed"). Ist sie inzwischen
 * von selbst abgelaufen, kann die neue Session angelegt werden.
 */
async function expireOpenSession(stripe: Stripe, sessionId: string): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return;
  } catch (error) {
    let again: Stripe.Checkout.Session;
    try {
      again = await stripe.checkout.sessions.retrieve(sessionId);
    } catch {
      throw toDomainError("stripe_error", error);
    }
    if (isSessionPaid(again)) {
      throw new DomainError("checkout_already_completed", "Die Zahlung wurde bereits abgeschlossen und wird verarbeitet.");
    }
    if (again.status === "open") throw toDomainError("stripe_error", error);
  }
}

/**
 * Offene Checkout-Session einer Bestellung bei Stripe schliessen (z. B. beim Stornieren unbezahlter
 * Bestellungen), damit nach der Stornierung nicht mehr bezahlt werden kann. Gibt true zurueck, wenn eine Session geschlossen wurde.
 */
export async function expireCheckoutSession(orderId: string): Promise<boolean> {
  return (await closeCheckoutSession(orderId)) === "expired";
}

/**
 * Wie expireCheckoutSession, meldet aber den Zustand der Session:
 * - "none": zur Bestellung gibt es keine Session,
 * - "expired": die offene Session wurde jetzt geschlossen,
 * - "closed": die Session war bereits abgelaufen bzw. ohne erfolgte Zahlung beendet,
 * - "paid": die Session ist bezahlt (der Webhook verbucht die Zahlung) - nicht stornieren.
 */
export async function closeCheckoutSession(orderId: string): Promise<"none" | "expired" | "closed" | "paid"> {
  const id = parseInput(uuidSchema, orderId);
  const db = await getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order?.stripeCheckoutSessionId) return "none";
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
  if (session.payment_status === "paid" || (session.status === "complete" && session.payment_status === "no_payment_required")) return "paid";
  if (session.status !== "open") return "closed";
  try {
    await stripe.checkout.sessions.expire(session.id);
  } catch (error) {
    // Zwischen Abruf und Schliessen bezahlt oder abgelaufen: Zustand erneut lesen.
    const again = await stripe.checkout.sessions.retrieve(session.id);
    if (again.payment_status === "paid") return "paid";
    if (again.status !== "open") return "closed";
    throw error;
  }
  return "expired";
}

/* ------------------------------------------------------------------ */
/* Webhook                                                             */
/* ------------------------------------------------------------------ */

async function findOrderForSession(session: Stripe.Checkout.Session): Promise<OrderRow | null> {
  const db = await getDb();
  const candidate = uuidSchema.safeParse(session.metadata?.orderId ?? session.client_reference_id);
  if (candidate.success) {
    const [byId] = await db.select().from(orders).where(eq(orders.id, candidate.data));
    if (byId) return byId;
  }
  const [bySession] = await db.select().from(orders).where(eq(orders.stripeCheckoutSessionId, session.id));
  return bySession ?? null;
}

async function findPayment(paymentIntentId: string | null, chargeId: string | null): Promise<PaymentRow | null> {
  const db = await getDb();
  if (paymentIntentId) {
    const [row] = await db.select().from(payments).where(eq(payments.stripePaymentIntentId, paymentIntentId));
    if (row) return row;
  }
  if (chargeId) {
    const [row] = await db.select().from(payments).where(eq(payments.stripeChargeId, chargeId));
    if (row) return row;
  }
  return null;
}

async function onSessionPaid(stripe: Stripe, session: Stripe.Checkout.Session, livemode: boolean): Promise<boolean> {
  const order = await findOrderForSession(session);
  if (!order) return false;
  // Verzoegerte Zahlarten (z. B. SEPA): Abschluss folgt mit async_payment_succeeded.
  if (session.payment_status !== "paid") return true;

  const paymentIntentId = idOf(session.payment_intent);
  if (!paymentIntentId) {
    throw new DomainError("payment_intent_missing", "Bezahlte Session ohne PaymentIntent.", { sessionId: session.id });
  }
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
  const charge = intent.latest_charge && typeof intent.latest_charge !== "string" ? intent.latest_charge : null;
  const amountCents = session.amount_total ?? intent.amount_received;
  const currency = (session.currency ?? intent.currency).toLowerCase();

  await markOrderPaid({
    orderId: order.id,
    stripePaymentIntentId: paymentIntentId,
    stripeChargeId: idOf(intent.latest_charge),
    amountCents,
    method: charge?.payment_method_details?.type ?? null,
    livemode,
  });

  if (amountCents !== order.totalCents || currency !== "eur") {
    const data = { orderNumber: order.number, expectedCents: order.totalCents, paidCents: amountCents, currency, sessionId: session.id };
    await audit({ action: "payment.amount_mismatch", entity: "order", entityId: order.id, data });
    await alertAdmin("payment_amount_mismatch", "order", order.id, data, `alert:payment_amount_mismatch:${session.id}`);
  }

  const payment = await findPayment(paymentIntentId, null);
  if (payment) {
    await enqueueJob("payments.sync_fee", { paymentId: payment.id }, { dedupeKey: `payments.sync_fee:${payment.id}` });
  }
  return true;
}

async function onSessionUnpaid(session: Stripe.Checkout.Session, reason: string): Promise<boolean> {
  const order = await findOrderForSession(session);
  if (!order) return false;
  if (order.status !== "pending_payment") return true;
  // Eine aeltere, abgelaufene Session darf die Bestellung nicht stornieren, wenn bereits eine neue laeuft.
  if (order.stripeCheckoutSessionId && order.stripeCheckoutSessionId !== session.id) return true;
  if (session.payment_status === "paid") return true;
  await cancelUnpaidOrder(order.id, reason);
  return true;
}

/** Gleicht eine Stripe-Erstattung mit der Tabelle refunds ab (legt Dashboard-Erstattungen an). */
async function syncRefund(refund: Stripe.Refund): Promise<boolean> {
  const db = await getDb();
  let row: RefundRow | undefined = (await db.select().from(refunds).where(eq(refunds.stripeRefundId, refund.id)))[0];

  if (!row) {
    // Eigene Erstattung, deren Stripe-ID noch nicht gespeichert ist (Webhook war schneller).
    const ownId = uuidSchema.safeParse(refund.metadata?.refundId);
    if (ownId.success) {
      const [linked] = await db
        .update(refunds)
        .set({ stripeRefundId: refund.id })
        .where(and(eq(refunds.id, ownId.data), isNull(refunds.stripeRefundId)))
        .returning();
      row = linked;
    }
  }

  if (!row) {
    const payment = await findPayment(idOf(refund.payment_intent), idOf(refund.charge));
    if (!payment) return false;
    await db
      .insert(refunds)
      .values({
        orderId: payment.orderId,
        paymentId: payment.id,
        stripeRefundId: refund.id,
        amountCents: refund.amount,
        reason: refund.reason ?? "stripe_dashboard",
        status: "pending",
      })
      .onConflictDoNothing({ target: refunds.stripeRefundId });
    row = (await db.select().from(refunds).where(eq(refunds.stripeRefundId, refund.id)))[0];
    if (!row) throw new DomainError("refund_sync_failed", "Erstattung konnte nicht angelegt werden.", { stripeRefundId: refund.id });
  }

  if (refund.status === "succeeded") {
    if (row.status !== "succeeded" || row.amountCents !== refund.amount) {
      await db.update(refunds).set({ status: "succeeded", amountCents: refund.amount }).where(eq(refunds.id, row.id));
    }
    // Idempotent je Erstattung; wird bewusst auch bei Wiederholung aufgerufen.
    await onRefundSucceeded(row.id);
    return true;
  }

  if (refund.status === "failed" || refund.status === "canceled") {
    if (row.status !== "failed") {
      await db.update(refunds).set({ status: "failed" }).where(eq(refunds.id, row.id));
      const data = {
        refundId: row.id,
        stripeRefundId: refund.id,
        amountCents: refund.amount,
        stripeStatus: refund.status,
        failureReason: refund.failure_reason ?? null,
        previousStatus: row.status,
      };
      await audit({ action: "refund.failed", entity: "order", entityId: row.orderId, data });
      await alertAdmin("refund_failed", "order", row.orderId, data, `alert:refund_failed:${row.id}`);
    }
    return true;
  }

  // pending / requires_action: Zeile existiert, Abschluss folgt mit einem spaeteren Event.
  return true;
}

async function onChargeRefunded(stripe: Stripe, charge: Stripe.Charge): Promise<boolean> {
  let handled = false;
  // Die Erstattungen stehen nicht zuverlaessig im Event; daher bei Stripe abrufen (mit Blaettern).
  for await (const refund of stripe.refunds.list({ charge: charge.id, limit: 100 })) {
    if (await syncRefund(refund)) handled = true;
  }
  return handled;
}

/** Stripe-Konto-Spiegel (Modul stripe-account) erst bei Bedarf laden: kein Importzyklus, keine Job-Registrierung im Webhook-Pfad. */
async function loadStripeAccountSync() {
  return import("@/server/stripe-account/sync");
}

async function onDisputeCreated(dispute: Stripe.Dispute): Promise<boolean> {
  // Anfechtung in die Tabelle disputes spiegeln (Cashflow-Ruecklage, Stripe-Seite), auch ohne bekannte Zahlung.
  const { upsertDisputeFromStripe } = await loadStripeAccountSync();
  await upsertDisputeFromStripe(dispute);
  const payment = await findPayment(idOf(dispute.payment_intent), idOf(dispute.charge));
  if (!payment) return false;
  const data = {
    disputeId: dispute.id,
    amountCents: dispute.amount,
    currency: dispute.currency,
    reason: dispute.reason,
    status: dispute.status,
    chargeId: idOf(dispute.charge),
    evidenceDueBy: dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000).toISOString() : null,
  };
  await audit({ action: "payment.dispute_created", entity: "order", entityId: payment.orderId, data });
  await alertAdmin("dispute_created", "order", payment.orderId, data, `alert:dispute_created:${dispute.id}`);
  return true;
}

async function dispatchEvent(stripe: Stripe, event: Stripe.Event): Promise<boolean> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return onSessionPaid(stripe, event.data.object, event.livemode);
    case "checkout.session.async_payment_failed":
      return onSessionUnpaid(event.data.object, "stripe_async_payment_failed");
    case "checkout.session.expired":
      return onSessionUnpaid(event.data.object, "stripe_session_expired");
    case "charge.refunded":
      return onChargeRefunded(stripe, event.data.object);
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
    case "charge.refund.updated":
      return syncRefund(event.data.object);
    case "charge.dispute.created":
      return onDisputeCreated(event.data.object);
    case "charge.dispute.updated":
    case "charge.dispute.closed":
    case "charge.dispute.funds_withdrawn":
    case "charge.dispute.funds_reinstated": {
      const { upsertDisputeFromStripe } = await loadStripeAccountSync();
      await upsertDisputeFromStripe(event.data.object);
      return true;
    }
    case "payout.created":
    case "payout.updated":
    case "payout.paid":
    case "payout.failed":
    case "payout.canceled": {
      const { upsertPayoutFromStripe } = await loadStripeAccountSync();
      await upsertPayoutFromStripe(event.data.object);
      return true;
    }
    default:
      return false;
  }
}

export async function handleWebhook(rawBody: string, signatureHeader: string | null): Promise<{ handled: boolean; type: string }> {
  if (typeof rawBody !== "string" || rawBody === "" || !signatureHeader) {
    throw new DomainError("invalid_signature", "Signatur oder Inhalt fehlt.");
  }
  const stripe = getStripe();
  const secret = webhookSecret();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signatureHeader, secret);
  } catch {
    throw new DomainError("invalid_signature", "Signaturpruefung fehlgeschlagen.");
  }

  const db = await getDb();
  const inserted = await db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type, livemode: event.livemode })
    .onConflictDoNothing()
    .returning({ id: stripeEvents.id });
  if (inserted.length === 0) {
    const [known] = await db.select().from(stripeEvents).where(eq(stripeEvents.id, event.id));
    // Bereits erfolgreich verarbeitet; ein frueher fehlgeschlagener Versuch wird erneut verarbeitet.
    if (known?.processedAt) return { handled: false, type: event.type };
  }

  // Events aus dem jeweils anderen Modus (Test/Live) duerfen keine Bestellungen veraendern.
  if (event.livemode !== (stripeMode() === "live")) {
    await db.update(stripeEvents).set({ processedAt: new Date(), error: "livemode_mismatch" }).where(eq(stripeEvents.id, event.id));
    return { handled: false, type: event.type };
  }

  try {
    const handled = await dispatchEvent(stripe, event);
    await db.update(stripeEvents).set({ processedAt: new Date(), error: null }).where(eq(stripeEvents.id, event.id));
    return { handled, type: event.type };
  } catch (error) {
    await db
      .update(stripeEvents)
      .set({ error: sanitizeErrorText(errorMessage(error)).slice(0, 2000) })
      .where(eq(stripeEvents.id, event.id));
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Erstattung                                                          */
/* ------------------------------------------------------------------ */

const refundInputSchema = z.object({
  orderId: uuidSchema,
  amountCents: z.number().int().positive(),
  reason: z.string().trim().max(500).optional(),
  actorId: uuidSchema.nullish(),
  /** Bestimmte Zahlung erstatten (z. B. eine Doppelzahlung); ohne Angabe die Hauptzahlung der Bestellung. */
  paymentId: uuidSchema.nullish(),
});

const STRIPE_REFUND_REASONS = ["duplicate", "fraudulent", "requested_by_customer"] as const;
type StripeRefundReason = (typeof STRIPE_REFUND_REASONS)[number];

function isStripeRefundReason(value: string): value is StripeRefundReason {
  return (STRIPE_REFUND_REASONS as readonly string[]).includes(value);
}

export async function refundOrder(input: {
  orderId: string;
  amountCents: number;
  reason?: string;
  actorId?: string | null;
  paymentId?: string | null;
}): Promise<{ refundId: string }> {
  const { orderId, amountCents, reason, actorId, paymentId } = parseInput(refundInputSchema, input);
  const stripe = getStripe();
  const db = await getDb();

  // Pruefung und Reservierung unter Zeilensperre, damit parallele Erstattungen den Betrag nicht ueberschreiten.
  const prepared = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden.", { orderId });

    // Erfolgreiche Zahlungen der Bestellung, aelteste zuerst.
    const candidates = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, order.id), inArray(payments.status, ["succeeded", "partially_refunded", "refunded"])))
      .orderBy(asc(payments.createdAt), asc(payments.id));
    // Hauptzahlung = Zahlung mit dem PaymentIntent der Bestellung; sonst die aelteste erfolgreiche Zahlung.
    // Eine spaetere Doppelzahlung (markOrderPaid: "duplicate_payment") wird nur auf ausdrueckliche Angabe erstattet.
    const main = candidates.find((p) => order.stripePaymentIntentId !== null && p.stripePaymentIntentId === order.stripePaymentIntentId) ?? candidates[0];
    const payment = paymentId ? candidates.find((p) => p.id === paymentId) : main;
    if (paymentId && !payment) {
      throw new DomainError("payment_not_found", "Zur Bestellung liegt keine erfolgreiche Zahlung mit dieser ID vor.", { orderId, paymentId });
    }
    if (!payment || !payment.stripePaymentIntentId) {
      throw new DomainError("order_not_paid", "Zur Bestellung liegt keine erfolgreiche Stripe-Zahlung vor.", { orderId });
    }
    const isMain = main !== undefined && payment.id === main.id;

    // Offene und abgeschlossene Erstattungen dieser Zahlung zaehlen (bei der Hauptzahlung auch solche ohne
    // Zahlungsbezug); fehlgeschlagene geben den Betrag wieder frei.
    const ofPayment = isMain ? or(eq(refunds.paymentId, payment.id), isNull(refunds.paymentId)) : eq(refunds.paymentId, payment.id);
    const [reservedRow] = await tx
      .select({ total: sql<string>`coalesce(sum(${refunds.amountCents}), 0)` })
      .from(refunds)
      .where(and(eq(refunds.orderId, order.id), ne(refunds.status, "failed"), ofPayment));
    // orders.refundedCents fuehrt nur Erstattungen der Hauptzahlung.
    const reservedCents = Math.max(Number(reservedRow?.total ?? 0), isMain ? order.refundedCents : 0);
    const refundableCents = payment.amountCents - reservedCents;
    if (amountCents > refundableCents) {
      throw new DomainError("refund_exceeds_paid", "Erstattungsbetrag uebersteigt den erstattbaren Betrag.", {
        requestedCents: amountCents,
        refundableCents: Math.max(refundableCents, 0),
      });
    }

    const [created] = await tx
      .insert(refunds)
      .values({ orderId: order.id, paymentId: payment.id, amountCents, reason: reason || null, status: "pending", createdBy: actorId ?? null })
      .returning({ id: refunds.id });
    if (!created) throw new DomainError("refund_create_failed", "Erstattung konnte nicht angelegt werden.");
    return { refundId: created.id, paymentIntentId: payment.stripePaymentIntentId, orderNumber: order.number };
  });

  const { refundId, paymentIntentId, orderNumber } = prepared;
  const auditData = { refundId, orderNumber, amountCents, reason: reason || null, actorId: actorId ?? null };

  let stripeRefund: Stripe.Refund;
  try {
    stripeRefund = await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        amount: amountCents,
        ...(reason && isStripeRefundReason(reason) ? { reason } : {}),
        metadata: { refundId, orderId, orderNumber, ...(reason ? { note: reason } : {}) },
      },
      { idempotencyKey: `refund:${refundId}` },
    );
  } catch (error) {
    // Sollte Stripe die Erstattung trotz Fehlermeldung ausgefuehrt haben, stellt der Webhook sie ueber metadata.refundId wieder richtig.
    await db.update(refunds).set({ status: "failed" }).where(and(eq(refunds.id, refundId), eq(refunds.status, "pending")));
    await audit({ action: "refund.request_failed", entity: "order", entityId: orderId, data: { ...auditData, error: errorMessage(error) } });
    throw toDomainError("stripe_refund_failed", error);
  }

  await db
    .update(refunds)
    .set({ stripeRefundId: stripeRefund.id })
    .where(and(eq(refunds.id, refundId), or(isNull(refunds.stripeRefundId), eq(refunds.stripeRefundId, stripeRefund.id))));

  if (stripeRefund.status === "failed" || stripeRefund.status === "canceled") {
    await db.update(refunds).set({ status: "failed" }).where(and(eq(refunds.id, refundId), eq(refunds.status, "pending")));
    await audit({
      action: "refund.request_failed",
      entity: "order",
      entityId: orderId,
      data: { ...auditData, stripeRefundId: stripeRefund.id, error: stripeRefund.failure_reason ?? stripeRefund.status },
    });
    throw new DomainError("stripe_refund_failed", "Stripe hat die Erstattung abgelehnt.", {
      stripeRefundId: stripeRefund.id,
      failureReason: stripeRefund.failure_reason ?? null,
    });
  }

  await audit({ action: "refund.requested", entity: "order", entityId: orderId, data: { ...auditData, stripeRefundId: stripeRefund.id } });
  return { refundId };
}

/* ------------------------------------------------------------------ */
/* Gebuehren                                                           */
/* ------------------------------------------------------------------ */

export async function syncPaymentFee(paymentId: string): Promise<void> {
  const id = parseInput(uuidSchema, paymentId);
  const db = await getDb();
  const [payment] = await db.select().from(payments).where(eq(payments.id, id));
  if (!payment) throw new DomainError("payment_not_found", "Zahlung nicht gefunden.", { paymentId: id });

  const stripe = getStripe();
  let charge: Stripe.Charge | null = null;
  if (payment.stripeChargeId) {
    charge = await stripe.charges.retrieve(payment.stripeChargeId, { expand: ["balance_transaction"] });
  } else if (payment.stripePaymentIntentId) {
    const intent = await stripe.paymentIntents.retrieve(payment.stripePaymentIntentId, { expand: ["latest_charge.balance_transaction"] });
    charge = intent.latest_charge && typeof intent.latest_charge !== "string" ? intent.latest_charge : null;
  } else {
    throw new DomainError("payment_without_stripe_reference", "Zahlung ohne Stripe-Referenz.", { paymentId: id });
  }
  if (!charge) throw new DomainError("charge_not_available", "Zur Zahlung liegt noch keine Belastung vor.", { paymentId: id });

  const balanceTransaction = charge.balance_transaction;
  if (!balanceTransaction || typeof balanceTransaction === "string") {
    // Der Job wird mit Backoff wiederholt, bis Stripe die Buchung bereitstellt.
    throw new DomainError("balance_transaction_pending", "Die Stripe-Balance-Transaktion ist noch nicht verfuegbar.", { paymentId: id });
  }
  if (balanceTransaction.currency.toLowerCase() !== "eur") {
    throw new DomainError("fee_currency_unsupported", "Stripe-Gebuehr liegt nicht in EUR vor.", {
      paymentId: id,
      currency: balanceTransaction.currency,
    });
  }

  const feeCents = balanceTransaction.fee;
  const chargedAt = new Date(balanceTransaction.created * 1000);
  const chargeId = charge.id;
  const balanceTransactionId = balanceTransaction.id;
  // Zahlung und Journalbuchung gemeinsam: scheitert die Buchung, bleibt auch feeCents leer und der Job wiederholt beides.
  await db.transaction(async (tx) => {
    await tx
      .update(payments)
      .set({ feeCents, stripeBalanceTransactionId: balanceTransactionId, stripeChargeId: chargeId, updatedAt: new Date() })
      .where(eq(payments.id, payment.id));
    if (feeCents === 0) return;
    const [order] = await tx.select({ number: orders.number }).from(orders).where(eq(orders.id, payment.orderId));
    // Ist der Monat der Belastung bereits abgeschlossen (Job lief nach der Periodensperre), wird in der offenen Periode
    // gebucht und das Originaldatum in der Beschreibung festgehalten - sonst scheiterte jede Wiederholung an period_locked.
    const { date, shiftedFrom } = await ledgerDateInOpenPeriod(chargedAt, tx);
    const label = `Stripe-Gebuehr ${order?.number ?? payment.orderId}`;
    await recordLedgerEntry(
      {
        date,
        type: "stripe_fee",
        description: shiftedFrom ? `${label} (Belastung vom ${shiftedFrom}, Periode bereits gesperrt)` : label,
        amountCents: -feeCents,
        orderId: payment.orderId,
        paymentId: payment.id,
        dedupeKey: `stripe_fee:${payment.id}`,
      },
      tx,
    );
  });
}

/* ------------------------------------------------------------------ */
/* Status fuer die Verwaltung                                          */
/* ------------------------------------------------------------------ */

export type StripeStatus = {
  mode: "test" | "live" | "unconfigured";
  configured: boolean;
  /** Art des hinterlegten Schluessels, unabhaengig von der Freigabe. */
  keyKind: "none" | "test" | "live" | "invalid";
  /** true, wenn ein Live-Schluessel hinterlegt, aber nicht freigegeben ist. */
  liveKeyBlocked: boolean;
  liveModeConfirmed: boolean;
  webhookSecretSet: boolean;
  account: {
    id: string;
    country: string | null;
    defaultCurrency: string | null;
    chargesEnabled: boolean;
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
  } | null;
  /** Fehlermeldung des Kontoabrufs (z. B. ungueltiger Schluessel). */
  accountError: string | null;
};

export async function getStripeStatus(): Promise<StripeStatus> {
  const keyKind = stripeKeyKind();
  const mode = stripeMode();
  const status: StripeStatus = {
    mode,
    configured: mode !== "unconfigured",
    keyKind,
    liveKeyBlocked: keyKind === "live" && !isLiveModeConfirmed(),
    liveModeConfirmed: isLiveModeConfirmed(),
    webhookSecretSet: env().STRIPE_WEBHOOK_SECRET.trim() !== "",
    account: null,
    accountError: null,
  };
  if (mode === "unconfigured") return status;
  try {
    const account = await getStripe().accounts.retrieveCurrent();
    status.account = {
      id: account.id,
      country: account.country ?? null,
      defaultCurrency: account.default_currency ?? null,
      chargesEnabled: account.charges_enabled === true,
      payoutsEnabled: account.payouts_enabled === true,
      detailsSubmitted: account.details_submitted === true,
    };
  } catch (error) {
    status.accountError = errorMessage(error);
  }
  return status;
}

const _contract: PaymentsModule = {
  isStripeConfigured,
  stripeMode,
  createCheckoutSession,
  handleWebhook,
  refundOrder,
  syncPaymentFee,
};
void _contract;
