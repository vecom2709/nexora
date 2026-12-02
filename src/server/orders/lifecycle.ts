import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Tx } from "@/db";
import { cartItems, carts, discountCodes, orderItems, orders, payments, products, purchaseOrders, refunds, shipments } from "@/db/schema";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";
import { releaseStock, reserveStock } from "@/server/catalog";
import { DomainError, type EmailMessage, type EmailTemplate } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { getSettings, type ShopSettings } from "@/server/settings";
import { assertTransition, type OrderStatus } from "./transitions";

type OrderRow = typeof orders.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;

const idSchema = z.uuid();

function parseId(value: string, field: string): string {
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) throw new DomainError("validation_failed", `Ungueltige ID: ${field}`, { field });
  return parsed.data;
}

async function lockOrder(tx: Tx, orderId: string): Promise<OrderRow> {
  const order = (await tx.select().from(orders).where(eq(orders.id, orderId)).for("update"))[0];
  if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden", { orderId });
  return order;
}

/** Bestandsrelevante Mengen der Bestellung, je Variante zusammengefasst. */
async function stockItemsOf(tx: Tx, orderId: string): Promise<{ variantId: string; quantity: number }[]> {
  const rows = await tx.select({ variantId: orderItems.variantId, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, orderId));
  const byVariant = new Map<string, number>();
  for (const r of rows) if (r.variantId) byVariant.set(r.variantId, (byVariant.get(r.variantId) ?? 0) + r.quantity);
  return [...byVariant].map(([variantId, quantity]) => ({ variantId, quantity }));
}

function localeOf(order: Pick<OrderRow, "locale">): Locale {
  return isLocale(order.locale) ? order.locale : DEFAULT_LOCALE;
}

function customerMail(order: OrderRow, template: EmailTemplate, data: Record<string, unknown>): EmailMessage {
  return { to: order.email, template, locale: localeOf(order), data: { orderId: order.id, ...data }, entity: "order", entityId: order.id };
}

/** Hinweis an den Betreiber; null, wenn keine Empfaengeradresse hinterlegt ist. */
function adminAlert(settings: ShopSettings, order: OrderRow, kind: string, data: Record<string, unknown>): EmailMessage | null {
  const to = settings.shop.supportEmail || settings.company.email;
  if (!to) {
    console.error(`[orders] Admin-Hinweis "${kind}" fuer ${order.number} nicht zustellbar: keine supportEmail hinterlegt.`);
    return null;
  }
  return {
    to,
    template: "admin_alert",
    locale: settings.shop.defaultLocale,
    data: { kind, orderId: order.id, orderNumber: order.number, ...data },
    entity: "order",
    entityId: order.id,
  };
}

async function setStatus(tx: Tx, order: OrderRow, to: OrderStatus, extra: Partial<typeof orders.$inferInsert> = {}): Promise<void> {
  assertTransition(order.status, to);
  await tx
    .update(orders)
    .set({ ...extra, status: to, updatedAt: new Date() })
    .where(eq(orders.id, order.id));
}

/* ------------------------------------------------------------------ */
/* Zahlung                                                             */
/* ------------------------------------------------------------------ */

const paidSchema = z.object({
  orderId: z.uuid(),
  stripePaymentIntentId: z.string().min(1).max(255),
  stripeChargeId: z.string().min(1).max(255).nullish().transform((v) => v ?? null),
  amountCents: z.number().int().min(0),
  method: z.string().min(1).max(64).nullish().transform((v) => v ?? null),
  livemode: z.boolean(),
});
type PaidInput = z.infer<typeof paidSchema>;

/** Zahlungsdatensatz anlegen oder aktualisieren (eindeutig je PaymentIntent). */
async function recordPayment(tx: Tx, order: OrderRow, input: PaidInput, existing: PaymentRow | undefined): Promise<string> {
  const values = {
    stripePaymentIntentId: input.stripePaymentIntentId,
    amountCents: input.amountCents,
    status: "succeeded" as const,
    livemode: input.livemode,
    updatedAt: new Date(),
  };
  // Eine vom Zahlungsmodul vorbereitete offene Zeile ohne PaymentIntent wird uebernommen.
  const target =
    existing ??
    (
      await tx
        .select()
        .from(payments)
        .where(and(eq(payments.orderId, order.id), isNull(payments.stripePaymentIntentId), eq(payments.status, "pending")))
        .limit(1)
    )[0];
  if (target) {
    await tx
      .update(payments)
      .set({ ...values, stripeChargeId: input.stripeChargeId ?? target.stripeChargeId, method: input.method ?? target.method })
      .where(eq(payments.id, target.id));
    return target.id;
  }
  const inserted = await tx
    .insert(payments)
    .values({ ...values, orderId: order.id, provider: "stripe", stripeChargeId: input.stripeChargeId, method: input.method, currency: order.currency })
    .returning({ id: payments.id });
  const id = inserted[0]?.id;
  if (!id) throw new Error("Zahlung konnte nicht gespeichert werden");
  return id;
}

type PaidOutcome = { kind: "done" } | { kind: "amount_mismatch"; order: OrderRow };

export async function markOrderPaid(input: {
  orderId: string;
  stripePaymentIntentId: string;
  stripeChargeId?: string | null;
  amountCents: number;
  method?: string | null;
  livemode: boolean;
}): Promise<void> {
  const parsed = paidSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("validation_failed", "Ungueltige Zahlungsdaten", { issues: parsed.error.issues.map((i) => i.path.join(".")) });
  const data = parsed.data;
  // Einstellungen vor der Transaktion lesen (eigene Verbindung).
  const settings = await getSettings();
  const db = await getDb();

  const outcome = await db.transaction(async (tx): Promise<PaidOutcome> => {
    const order = await lockOrder(tx, data.orderId);
    const existing = (await tx.select().from(payments).where(eq(payments.stripePaymentIntentId, data.stripePaymentIntentId)).limit(1))[0];
    if (existing && existing.orderId !== order.id) {
      throw new DomainError("payment_intent_conflict", "PaymentIntent gehoert zu einer anderen Bestellung", { orderId: order.id });
    }
    // Idempotenz: diese Zahlung wurde bereits verarbeitet.
    if (existing && existing.status !== "pending" && existing.status !== "failed") return { kind: "done" };

    const wasPaidBefore = order.paidAt !== null || (order.status !== "pending_payment" && order.status !== "cancelled");
    if (wasPaidBefore) {
      if (order.stripePaymentIntentId === data.stripePaymentIntentId) return { kind: "done" };
      // Zweite Zahlung zu einer bereits bezahlten Bestellung: festhalten und melden, nichts doppelt ausloesen.
      const paymentId = await recordPayment(tx, order, data, existing);
      const alert = adminAlert(settings, order, "duplicate_payment", { paymentId, amountCents: data.amountCents });
      if (alert) await enqueueJob("email.send", alert, { dedupeKey: `email:admin_alert:duplicate_payment:${data.stripePaymentIntentId}`, tx });
      return { kind: "done" };
    }

    if (data.amountCents !== order.totalCents) return { kind: "amount_mismatch", order };

    if (order.status === "cancelled") {
      // Zahlung nach Stornierung (Zeitablauf): Bestand erneut reservieren; der Savepoint haelt die Transaktion bei Fehlschlag intakt.
      const items = await stockItemsOf(tx, order.id);
      let reserved = true;
      try {
        await tx.transaction(async (sp) => {
          await reserveStock(sp, items);
        });
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        reserved = false;
      }
      if (!reserved) {
        const paymentId = await recordPayment(tx, order, data, existing);
        await tx.update(orders).set({ stripePaymentIntentId: data.stripePaymentIntentId, updatedAt: new Date() }).where(eq(orders.id, order.id));
        const alert = adminAlert(settings, order, "paid_after_cancellation_no_stock", { paymentId, amountCents: data.amountCents });
        if (alert) await enqueueJob("email.send", alert, { dedupeKey: `email:admin_alert:paid_after_cancellation:${order.id}`, tx });
        return { kind: "done" };
      }
    }

    const paymentId = await recordPayment(tx, order, data, existing);
    await setStatus(tx, order, "paid", { paidAt: new Date(), cancelledAt: null, cancelReason: null, stripePaymentIntentId: data.stripePaymentIntentId });

    // Warenkorb der Bestellung leeren (orders.cart_id, auch fuer Gaeste); aeltere Bestellungen ohne cart_id: Warenkoerbe des Kontos.
    const cartIds: string[] = [];
    if (order.cartId) cartIds.push(order.cartId);
    else if (order.userId) {
      const userCarts = await tx.select({ id: carts.id }).from(carts).where(eq(carts.userId, order.userId));
      cartIds.push(...userCarts.map((c) => c.id));
    }
    if (cartIds.length > 0) {
      await tx.delete(cartItems).where(inArray(cartItems.cartId, cartIds));
      await tx.update(carts).set({ discountCode: null, updatedAt: new Date() }).where(inArray(carts.id, cartIds));
    }
    if (order.discountCode) {
      // Atomare Erhoehung (Zeilensperre): nebenlaeufige Zahlungen zaehlen nie doppelt oder gar nicht.
      const used = await tx
        .update(discountCodes)
        .set({ usedCount: sql`${discountCodes.usedCount} + 1` })
        .where(sql`upper(${discountCodes.code}) = ${order.discountCode.toUpperCase()}`)
        .returning({ code: discountCodes.code, usedCount: discountCodes.usedCount, maxUses: discountCodes.maxUses });
      const code = used[0];
      if (code && code.maxUses !== null && code.usedCount > code.maxUses) {
        // Die Zahlung ist erfolgt und wird nicht abgelehnt; der Betreiber entscheidet ueber den Mehrverbrauch.
        const alert = adminAlert(settings, order, "discount_max_uses_exceeded", { code: code.code, usedCount: code.usedCount, maxUses: code.maxUses });
        if (alert) await enqueueJob("email.send", alert, { dedupeKey: `email:admin_alert:discount_max_uses:${order.id}`, tx });
      }
    }

    await enqueueJob("invoice.issue", { orderId: order.id }, { dedupeKey: `invoice.issue:${order.id}`, tx });
    await enqueueJob("supplier.create_purchase_orders", { orderId: order.id }, { dedupeKey: `supplier.create_purchase_orders:${order.id}`, tx });
    await enqueueJob("payments.sync_fee", { paymentId }, { dedupeKey: `payments.sync_fee:${paymentId}`, tx });
    await enqueueJob("email.send", customerMail(order, "order_confirmation", {}), { dedupeKey: `email:order_confirmation:${order.id}`, tx });
    return { kind: "done" };
  });

  if (outcome.kind === "amount_mismatch") {
    const { order } = outcome;
    const alert = adminAlert(settings, order, "amount_mismatch", {
      expectedCents: order.totalCents,
      receivedCents: data.amountCents,
      stripePaymentIntentId: data.stripePaymentIntentId,
    });
    if (alert) await enqueueJob("email.send", alert, { dedupeKey: `email:admin_alert:amount_mismatch:${data.stripePaymentIntentId}` });
    throw new DomainError("amount_mismatch", "Gezahlter Betrag weicht vom Bestellwert ab", {
      orderId: order.id,
      expectedCents: order.totalCents,
      receivedCents: data.amountCents,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Stornierung                                                         */
/* ------------------------------------------------------------------ */

/** Grund fuer den reinen Zeitablauf ohne Zahlungsversuch; dabei wird keine Stornomail verschickt. */
export const CANCEL_REASON_TIMEOUT = "timeout";
/** Derselbe Warenkorb wurde erneut abgesendet; die aeltere unbezahlte Bestellung wird still ersetzt. */
export const CANCEL_REASON_SUPERSEDED = "superseded";
const SILENT_CANCEL_REASONS: readonly string[] = [CANCEL_REASON_TIMEOUT, CANCEL_REASON_SUPERSEDED];

async function cancelPending(tx: Tx, order: OrderRow, reason: string): Promise<void> {
  await setStatus(tx, order, "cancelled", { cancelledAt: new Date(), cancelReason: reason });
  const items = await stockItemsOf(tx, order.id);
  if (items.length > 0) await releaseStock(tx, items);
  if (!SILENT_CANCEL_REASONS.includes(reason)) {
    await enqueueJob("email.send", customerMail(order, "order_cancelled", { reason }), { dedupeKey: `email:order_cancelled:${order.id}`, tx });
  }
}

export async function cancelUnpaidOrder(orderId: string, reason: string): Promise<void> {
  const id = parseId(orderId, "orderId");
  const parsedReason = z.string().trim().min(1).max(200).safeParse(reason);
  if (!parsedReason.success) throw new DomainError("validation_failed", "Stornogrund fehlt", { field: "reason" });
  const db = await getDb();
  const current = (await db.select({ status: orders.status, sessionId: orders.stripeCheckoutSessionId }).from(orders).where(eq(orders.id, id)).limit(1))[0];
  if (!current) throw new DomainError("order_not_found", "Bestellung nicht gefunden", { orderId: id });
  if (current.status !== "pending_payment") return;
  if (current.sessionId) await closeStripeSession(id);
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    // Nur unbezahlte Bestellungen; alles andere ist bereits erledigt (idempotent).
    if (order.status !== "pending_payment") return;
    await cancelPending(tx, order, parsedReason.data);
  });
}

/**
 * Schliesst vor der Stornierung die offene Stripe-Checkout-Session, damit danach nicht mehr bezahlt werden kann.
 * Ist die Session bereits bezahlt (Webhook noch unterwegs), wird nicht storniert: DomainError("checkout_already_completed").
 * Alle anderen Fehler (Stripe nicht erreichbar/nicht konfiguriert) verhindern die Stornierung nicht.
 */
async function closeStripeSession(orderId: string): Promise<void> {
  let state: string;
  try {
    // Spaet geladen: das Zahlungsmodul importiert seinerseits das Bestellmodul.
    const payments: { closeCheckoutSession(orderId: string): Promise<string> } = await import("@/server/payments");
    state = await payments.closeCheckoutSession(orderId);
  } catch (error) {
    console.error(`[orders] Checkout-Session der Bestellung ${orderId} konnte nicht geschlossen werden: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (state === "paid") {
    throw new DomainError("checkout_already_completed", "Die Zahlung wurde bereits abgeschlossen und wird verarbeitet.", { orderId });
  }
}

/**
 * Stornierung durch die Verwaltung. Unbezahlt: sofort (mit Stornomail). Bezahlt: nur nach vollstaendiger
 * Erstattung und nur vor dem Versand; sonst DomainError("refund_required") bzw. "invalid_transition".
 */
export async function adminCancelOrder(orderId: string, reason = "admin"): Promise<void> {
  const id = parseId(orderId, "orderId");
  const parsedReason = z.string().trim().min(1).max(200).safeParse(reason);
  if (!parsedReason.success) throw new DomainError("validation_failed", "Stornogrund fehlt", { field: "reason" });
  const db = await getDb();
  const current = (await db.select({ status: orders.status, sessionId: orders.stripeCheckoutSessionId }).from(orders).where(eq(orders.id, id)).limit(1))[0];
  if (current?.status === "pending_payment" && current.sessionId) await closeStripeSession(id);
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (order.status === "cancelled") return;
    if (order.status === "pending_payment") {
      // Die stillen Gruende sind dem automatischen Ablauf vorbehalten; die Verwaltung benachrichtigt den Kunden immer.
      await cancelPending(tx, order, SILENT_CANCEL_REASONS.includes(parsedReason.data) ? "admin" : parsedReason.data);
      return;
    }
    if (order.status === "paid" || order.status === "processing" || order.status === "partially_refunded") {
      if (order.shippedAt === null) {
        throw new DomainError("refund_required", "Bezahlte Bestellung zuerst vollstaendig erstatten", {
          orderId: order.id,
          openCents: order.totalCents - order.refundedCents,
        });
      }
      assertTransition(order.status, "cancelled");
    }
    if (order.status === "refunded" && order.shippedAt !== null) {
      throw new DomainError("invalid_transition", "Versendete Bestellung kann nicht storniert werden", { from: order.status, to: "cancelled" });
    }
    // refunded (vor Versand): Bestand wurde bereits bei der Vollerstattung freigegeben.
    await setStatus(tx, order, "cancelled", { cancelledAt: new Date(), cancelReason: parsedReason.data });
  });
}

/* ------------------------------------------------------------------ */
/* Versand                                                             */
/* ------------------------------------------------------------------ */

type ShipmentRow = typeof shipments.$inferSelect;

/**
 * Leitet den Versandstand der Bestellung aus Sendungen und Lieferantenbestellungen ab (innerhalb der
 * Transaktion des Aufrufers, Bestellung bereits gesperrt). Vollstaendig versendet, sobald jede nicht
 * stornierte Lieferantenbestellung versendet ist; ohne POs genuegt eine Sendung.
 * `shippedAt` ist der Zeitpunkt der ausloesenden Sendung, sonst der fruehesten Sendung.
 */
async function applyShipmentState(tx: Tx, order: OrderRow, orderShipments: ShipmentRow[], shippedAt: Date | null): Promise<void> {
  if (orderShipments.length === 0) return;
  const pos = await tx.select({ id: purchaseOrders.id, status: purchaseOrders.status }).from(purchaseOrders).where(eq(purchaseOrders.orderId, order.id));
  const shippedPoIds = new Set(orderShipments.map((s) => s.purchaseOrderId).filter((v): v is string => v !== null));
  const allShipped = pos
    .filter((p) => p.status !== "cancelled")
    .every((p) => p.status === "shipped" || p.status === "delivered" || shippedPoIds.has(p.id));
  const earliest = orderShipments.reduce<Date | null>((min, s) => (min === null || s.shippedAt < min ? s.shippedAt : min), null);
  const at = order.shippedAt ?? shippedAt ?? earliest ?? new Date();

  if (order.status === "paid" || order.status === "processing") {
    if (allShipped) await setStatus(tx, order, "shipped", { shippedAt: at });
    else if (order.status === "paid") await setStatus(tx, order, "processing");
  } else if ((order.status === "partially_refunded" || order.status === "refunded") && allShipped && order.shippedAt === null) {
    // Erstattungsstatus bleibt sichtbar; der Versand wird nur als Zeitpunkt festgehalten.
    await tx.update(orders).set({ shippedAt: at, updatedAt: new Date() }).where(eq(orders.id, order.id));
  }
}

export async function onShipmentRecorded(orderId: string, shipmentId: string): Promise<void> {
  const id = parseId(orderId, "orderId");
  const sid = parseId(shipmentId, "shipmentId");
  const db = await getDb();
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    const orderShipments = await tx.select().from(shipments).where(eq(shipments.orderId, order.id));
    const shipment = orderShipments.find((s) => s.id === sid);
    if (!shipment) throw new DomainError("shipment_not_found", "Sendung gehoert nicht zu dieser Bestellung", { orderId: order.id, shipmentId: sid });
    if (order.status === "pending_payment" || order.status === "cancelled") assertTransition(order.status, "shipped");

    await applyShipmentState(tx, order, orderShipments, shipment.shippedAt);

    await enqueueJob("email.send", customerMail(order, "order_shipped", { shipmentId: shipment.id }), {
      dedupeKey: `email:order_shipped:${shipment.id}`,
      tx,
    });
  });
}

/**
 * Bewertet den Versandstand neu, ohne dass eine Sendung erfasst wurde - z. B. nachdem die letzte noch
 * offene Lieferantenbestellung storniert wurde und die bereits erfassten Sendungen damit vollstaendig sind.
 * Setzt bei paid/processing "shipped" (bzw. haelt bei Erstattungsstatus nur shippedAt fest); ohne Sendung
 * oder bei unbezahlten/stornierten Bestellungen passiert nichts. Es wird keine E-Mail eingereiht. Idempotent.
 */
export async function reevaluateShipmentState(orderId: string): Promise<void> {
  const id = parseId(orderId, "orderId");
  const db = await getDb();
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (order.status === "pending_payment" || order.status === "cancelled" || order.status === "shipped" || order.status === "delivered") return;
    const orderShipments = await tx.select().from(shipments).where(eq(shipments.orderId, order.id));
    await applyShipmentState(tx, order, orderShipments, null);
  });
}

export async function markDelivered(orderId: string): Promise<void> {
  const id = parseId(orderId, "orderId");
  const db = await getDb();
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (order.status === "delivered") return;
    if ((order.status === "partially_refunded" || order.status === "refunded") && order.shippedAt !== null) {
      if (order.deliveredAt === null) await tx.update(orders).set({ deliveredAt: new Date(), updatedAt: new Date() }).where(eq(orders.id, order.id));
      return;
    }
    await setStatus(tx, order, "delivered", { deliveredAt: new Date() });
    await queueReviewRequest(tx, order);
  });
}

/**
 * Bitte um Bewertung nach der Zustellung (Template review_request, Links je Position auf
 * SHOP_ROUTES.review). Nur fuer Bestellungen mit Kundenkonto - Bewertungen setzen die Anmeldung voraus - und
 * nur, wenn mindestens eine Position auf ein noch vorhandenes Produkt verweist. Einmal je Bestellung (dedupeKey).
 */
async function queueReviewRequest(tx: Tx, order: OrderRow): Promise<void> {
  if (!order.userId) return;
  const [reviewable] = await tx
    .select({ id: orderItems.id })
    .from(orderItems)
    .innerJoin(products, eq(products.id, orderItems.productId))
    .where(eq(orderItems.orderId, order.id))
    .limit(1);
  if (!reviewable) return;
  await enqueueJob("email.send", customerMail(order, "review_request", {}), { dedupeKey: `email:review_request:${order.id}`, tx });
}

/* ------------------------------------------------------------------ */
/* Erstattung                                                          */
/* ------------------------------------------------------------------ */

/**
 * Zahlungen, die die Bestellung tatsaechlich bezahlt haben (PaymentIntent der Bestellung). Weitere erfolgreiche
 * Zahlungen sind Doppelzahlungen (markOrderPaid, Hinweis "duplicate_payment"); ihre Erstattung betrifft die
 * Bestellung nicht. Ohne gespeicherten PaymentIntent (Altbestand) gilt jede Zahlung als Hauptzahlung: null.
 */
async function mainPaymentIds(tx: Tx, order: OrderRow): Promise<string[] | null> {
  if (!order.stripePaymentIntentId) return null;
  const rows = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.orderId, order.id), eq(payments.stripePaymentIntentId, order.stripePaymentIntentId)));
  return rows.map((r) => r.id);
}

/** Status der Zahlung aus der Summe ihrer abgeschlossenen Erstattungen fortschreiben (die aktuelle zaehlt ueber ihre ID). */
async function updatePaymentRefundStatus(tx: Tx, payment: PaymentRow, refundId: string): Promise<void> {
  if (payment.status !== "succeeded" && payment.status !== "partially_refunded" && payment.status !== "refunded") return;
  const paymentSum = (
    await tx
      .select({ total: sql<number>`coalesce(sum(${refunds.amountCents}), 0)`.mapWith(Number) })
      .from(refunds)
      .where(and(eq(refunds.paymentId, payment.id), or(eq(refunds.status, "succeeded"), eq(refunds.id, refundId))))
  )[0];
  const refundedOfPayment = paymentSum?.total ?? 0;
  const paymentStatus = refundedOfPayment >= payment.amountCents ? "refunded" : refundedOfPayment > 0 ? "partially_refunded" : "succeeded";
  if (paymentStatus !== payment.status) {
    await tx.update(payments).set({ status: paymentStatus, updatedAt: new Date() }).where(eq(payments.id, payment.id));
  }
}

export async function onRefundSucceeded(refundId: string): Promise<void> {
  const id = parseId(refundId, "refundId");
  const settings = await getSettings();
  const db = await getDb();
  const found = (await db.select({ orderId: refunds.orderId }).from(refunds).where(eq(refunds.id, id)).limit(1))[0];
  if (!found) throw new DomainError("refund_not_found", "Erstattung nicht gefunden", { refundId: id });

  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, found.orderId);
    const refund = (await tx.select().from(refunds).where(eq(refunds.id, id)).limit(1))[0];
    if (!refund) throw new DomainError("refund_not_found", "Erstattung nicht gefunden", { refundId: id });
    if (refund.status === "failed") throw new DomainError("refund_not_succeeded", "Erstattung ist fehlgeschlagen", { refundId: id });

    const payment = refund.paymentId ? (await tx.select().from(payments).where(eq(payments.id, refund.paymentId)).limit(1))[0] : undefined;
    const mainIds = await mainPaymentIds(tx, order);
    const duplicatePayment = payment && mainIds !== null && payment.stripePaymentIntentId !== null && !mainIds.includes(payment.id) ? payment : null;
    if (duplicatePayment) {
      // Erstattung einer Doppelzahlung: die Bestellung bleibt bezahlt und wird geliefert. Nur der Zahlungsstatus
      // wird fortgeschrieben - kein Bestellstatus, kein Bestand, keine Gutschrift, keine Kundenmail.
      await updatePaymentRefundStatus(tx, duplicatePayment, id);
      const alert = adminAlert(settings, order, "duplicate_payment_refunded", {
        paymentId: duplicatePayment.id,
        stripePaymentIntentId: duplicatePayment.stripePaymentIntentId,
        refundId: id,
        amountCents: refund.amountCents,
      });
      if (alert) await enqueueJob("email.send", alert, { dedupeKey: `email:admin_alert:duplicate_payment_refunded:${id}`, tx });
      return;
    }
    if (order.status === "pending_payment") assertTransition(order.status, "refunded");

    // Summe neu bilden statt aufzuaddieren: wiederholte Aufrufe zaehlen eine Erstattung nie doppelt.
    // Nur Erstattungen der Hauptzahlung (oder ohne Zahlungsbezug) zaehlen; erstattete Doppelzahlungen nie.
    const ofMainPayment =
      mainIds === null ? undefined : mainIds.length > 0 ? or(isNull(refunds.paymentId), inArray(refunds.paymentId, mainIds)) : isNull(refunds.paymentId);
    const sumRow = (
      await tx
        .select({ total: sql<number>`coalesce(sum(${refunds.amountCents}), 0)`.mapWith(Number) })
        .from(refunds)
        .where(and(eq(refunds.orderId, order.id), or(eq(refunds.status, "succeeded"), eq(refunds.id, id)), ofMainPayment))
    )[0];
    const refundedCents = sumRow?.total ?? 0;
    const target: OrderStatus = refundedCents >= order.totalCents ? "refunded" : "partially_refunded";

    if (order.status === "cancelled" || order.status === target || refundedCents <= 0) {
      // Stornierte Bestellung (spaete Zahlung) bleibt storniert; nur der Betrag wird fortgeschrieben.
      await tx.update(orders).set({ refundedCents, updatedAt: new Date() }).where(eq(orders.id, order.id));
    } else {
      await setStatus(tx, order, target, { refundedCents });
      if (target === "refunded") {
        const shipped = order.shippedAt !== null || (await tx.select({ id: shipments.id }).from(shipments).where(eq(shipments.orderId, order.id)).limit(1)).length > 0;
        if (!shipped) {
          // Vollerstattung vor dem Versand: Ware geht nicht mehr raus, Bestand wieder freigeben.
          const items = await stockItemsOf(tx, order.id);
          if (items.length > 0) await releaseStock(tx, items);
          const openPos = await tx
            .select({ number: purchaseOrders.number })
            .from(purchaseOrders)
            .where(and(eq(purchaseOrders.orderId, order.id), inArray(purchaseOrders.status, ["pending", "sent", "confirmed"])));
          if (openPos.length > 0) {
            const alert = adminAlert(settings, order, "refunded_with_open_purchase_orders", { purchaseOrders: openPos.map((p) => p.number) });
            if (alert) await enqueueJob("email.send", alert, { dedupeKey: `email:admin_alert:refunded_open_po:${order.id}`, tx });
          }
        }
      }
    }

    // Status der zugehoerigen Zahlung fortschreiben (Summe aller abgeschlossenen Erstattungen dieser Zahlung).
    if (payment) await updatePaymentRefundStatus(tx, payment, id);

    // Spaete Zahlung auf eine stornierte Bestellung (paidAt null, kein Bestand mehr): es gibt keinen Verkauf und kein
    // Verkaufsdokument, also auch keine Gutschrift - der Job invoice.credit_note wuerde zwangslaeufig scheitern.
    // Zahlung und Rueckzahlung sind ein durchlaufender Betrag: weder die Zahlung noch ihre Rueckzahlung wird gebucht
    // (eine Buchung "refund" ohne "sale" wuerde Umsatz, Forfettario-Grenze, OSS und GuV verfaelschen). Der Abgleich
    // mit Stripe laeuft ueber payments/refunds (Zahlungsstatus oben fortgeschrieben).
    if (order.paidAt !== null) {
      await enqueueJob("invoice.credit_note", { refundId: id }, { dedupeKey: `invoice.credit_note:${id}`, tx });
    }
    await enqueueJob("email.send", customerMail(order, "order_refunded", { refundId: id, amountCents: refund.amountCents }), {
      dedupeKey: `email:order_refunded:${id}`,
      tx,
    });
  });
}
