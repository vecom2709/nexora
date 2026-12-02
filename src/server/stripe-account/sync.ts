import "server-only";
import type Stripe from "stripe";
import { desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { disputes, payments, payouts, stripeBalanceSnapshots } from "@/db/schema";
import { DomainError, type StripeSyncOutcome } from "@/server/contracts";
import { notifyAdminSafely } from "@/server/control/deps";
import { recordEvent } from "@/server/control/events";
import { parseControlInput } from "@/server/control/validation";
import { getStripe, isStripeConfigured, stripeMode } from "@/server/payments/client";
import { sanitizeErrorText } from "@/server/shared/sanitize";

/**
 * Spiegel des Stripe-Kontos: Guthaben, Auszahlungen, Anfechtungen.
 * Ohne konfigurierten Schluessel liefert jede Funktion { status: "not_connected" } (kein Fehler, keine Fehlerflut).
 * Diese Datei registriert keine Jobs (sie wird auch vom Webhook geladen); siehe ./jobs.ts.
 */

const DAY_MS = 86_400_000;
/** Erster Abgleich: so weit zurueck. */
export const INITIAL_SYNC_DAYS = 90;
/** Folgeabgleiche: Ueberlappung, damit Statuswechsel aelterer Objekte ankommen. */
export const SYNC_OVERLAP_DAYS = 14;
const MAX_OBJECTS_PER_SYNC = 2000;

const CLOSED_DISPUTE_STATUSES = new Set(["won", "lost", "warning_closed", "prevented"]);

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function fromUnix(value: number | null | undefined): Date | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value * 1000) : null;
}

function syncError(error: unknown, what: string): DomainError {
  if (error instanceof DomainError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new DomainError("stripe_sync_failed", `Stripe-Abgleich (${what}) fehlgeschlagen: ${sanitizeErrorText(message).slice(0, 500)}`, { what });
}

/* ------------------------------------------------------------------ */
/* Guthaben                                                            */
/* ------------------------------------------------------------------ */

function sumCurrency(list: { amount: number; currency: string }[] | undefined, currency: string): number {
  return (list ?? []).filter((b) => b.currency.toLowerCase() === currency).reduce((s, b) => s + b.amount, 0);
}

/** Job stripe.sync_balance: schreibt eine Momentaufnahme (EUR) nach stripe_balance_snapshots. */
export async function syncBalance(): Promise<StripeSyncOutcome> {
  if (!isStripeConfigured()) return { status: "not_connected" };
  let balance: Stripe.Balance;
  try {
    balance = await getStripe().balance.retrieve();
  } catch (error) {
    throw syncError(error, "balance");
  }
  const db = await getDb();
  await db.insert(stripeBalanceSnapshots).values({
    availableCents: sumCurrency(balance.available, "eur"),
    pendingCents: sumCurrency(balance.pending, "eur"),
    currency: "EUR",
    livemode: balance.livemode === true,
  });
  return { status: "ok", count: 1 };
}

/* ------------------------------------------------------------------ */
/* Auszahlungen                                                        */
/* ------------------------------------------------------------------ */

type PayoutLike = Pick<Stripe.Payout, "id" | "amount" | "currency" | "status" | "arrival_date" | "created" | "livemode">;

/** Upsert einer Auszahlung (idempotent ueber stripe_payout_id). Ergebnis: neu angelegt bzw. Statuswechsel. */
export async function upsertPayoutFromStripe(payout: PayoutLike): Promise<{ inserted: boolean; statusChanged: boolean; previousStatus: string | null }> {
  const db = await getDb();
  const [existing] = await db.select({ id: payouts.id, status: payouts.status }).from(payouts).where(eq(payouts.stripePayoutId, payout.id)).limit(1);
  const values = {
    amountCents: payout.amount,
    currency: payout.currency.toUpperCase(),
    status: payout.status,
    arrivalDate: fromUnix(payout.arrival_date),
    createdAtStripe: fromUnix(payout.created),
    livemode: payout.livemode === true,
  };
  if (!existing) {
    const inserted = await db
      .insert(payouts)
      .values({ stripePayoutId: payout.id, ...values })
      .onConflictDoNothing({ target: payouts.stripePayoutId })
      .returning({ id: payouts.id });
    if (inserted.length > 0) {
      await onPayoutStatus(payout, null);
      return { inserted: true, statusChanged: true, previousStatus: null };
    }
  }
  await db
    .update(payouts)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(payouts.stripePayoutId, payout.id));
  const previousStatus = existing?.status ?? null;
  const statusChanged = previousStatus !== payout.status;
  if (statusChanged) await onPayoutStatus(payout, previousStatus);
  return { inserted: false, statusChanged, previousStatus };
}

async function onPayoutStatus(payout: PayoutLike, previous: string | null): Promise<void> {
  if (payout.status !== "failed" && payout.status !== "canceled") return;
  const data = { payoutId: payout.id, amountCents: payout.amount, currency: payout.currency.toUpperCase(), status: payout.status, previousStatus: previous };
  await recordEvent({
    kind: `stripe.payout_${payout.status}`,
    severity: payout.status === "failed" ? "critical" : "warning",
    message: `Stripe-Auszahlung ${payout.id} ${payout.status === "failed" ? "fehlgeschlagen" : "storniert"}`,
    data,
    entity: "payout",
    entityId: payout.id,
  });
  await notifyAdminSafely(`payout_${payout.status}`, data);
}

const sinceSchema = z.object({ since: z.date().optional() }).prefault({});

async function defaultSince(kind: "payouts" | "disputes"): Promise<Date> {
  const db = await getDb();
  const column = kind === "payouts" ? payouts.createdAtStripe : disputes.createdAtStripe;
  const table = kind === "payouts" ? payouts : disputes;
  const [latest] = await db.select({ at: column }).from(table).orderBy(desc(column)).limit(1);
  const base = latest?.at ? latest.at.getTime() - SYNC_OVERLAP_DAYS * DAY_MS : Date.now() - INITIAL_SYNC_DAYS * DAY_MS;
  return new Date(base);
}

/** Job stripe.sync_payouts: Upsert in payouts (idempotent ueber stripe_payout_id). */
export async function syncPayouts(opts?: { since?: Date }): Promise<StripeSyncOutcome> {
  const o = parseControlInput(sinceSchema, opts ?? {});
  if (!isStripeConfigured()) return { status: "not_connected" };
  const since = o.since ?? (await defaultSince("payouts"));
  let count = 0;
  try {
    for await (const payout of getStripe().payouts.list({ created: { gte: Math.floor(since.getTime() / 1000) }, limit: 100 })) {
      await upsertPayoutFromStripe(payout);
      count++;
      if (count >= MAX_OBJECTS_PER_SYNC) break;
    }
  } catch (error) {
    throw syncError(error, "payouts");
  }
  return { status: "ok", count };
}

/* ------------------------------------------------------------------ */
/* Anfechtungen (Chargebacks)                                          */
/* ------------------------------------------------------------------ */

type DisputeLike = Pick<Stripe.Dispute, "id" | "amount" | "currency" | "reason" | "status" | "created" | "livemode"> & {
  charge: string | { id: string } | null;
  payment_intent: string | { id: string } | null;
  evidence_details?: { due_by: number | null } | null;
};

/** Upsert einer Anfechtung (idempotent ueber stripe_dispute_id); verknuepft Zahlung und Bestellung. */
export async function upsertDisputeFromStripe(dispute: DisputeLike): Promise<{ inserted: boolean; statusChanged: boolean; orderId: string | null }> {
  const db = await getDb();
  const chargeId = idOf(dispute.charge);
  const paymentIntentId = idOf(dispute.payment_intent);
  const matchers = [chargeId ? eq(payments.stripeChargeId, chargeId) : undefined, paymentIntentId ? eq(payments.stripePaymentIntentId, paymentIntentId) : undefined].filter(
    (m): m is NonNullable<typeof m> => m !== undefined,
  );
  const [payment] = matchers.length > 0 ? await db.select({ id: payments.id, orderId: payments.orderId }).from(payments).where(or(...matchers)).limit(1) : [];
  const [existing] = await db.select({ id: disputes.id, status: disputes.status, closedAt: disputes.closedAt }).from(disputes).where(eq(disputes.stripeDisputeId, dispute.id)).limit(1);
  const closed = CLOSED_DISPUTE_STATUSES.has(dispute.status);
  const values = {
    paymentId: payment?.id ?? null,
    orderId: payment?.orderId ?? null,
    amountCents: dispute.amount,
    currency: dispute.currency.toUpperCase(),
    reason: dispute.reason ?? null,
    status: dispute.status,
    evidenceDueBy: fromUnix(dispute.evidence_details?.due_by ?? null),
    createdAtStripe: fromUnix(dispute.created),
  };
  if (!existing) {
    const inserted = await db
      .insert(disputes)
      .values({ stripeDisputeId: dispute.id, ...values, closedAt: closed ? new Date() : null })
      .onConflictDoNothing({ target: disputes.stripeDisputeId })
      .returning({ id: disputes.id });
    if (inserted.length > 0) {
      await recordEvent({
        kind: "stripe.dispute_created",
        severity: "critical",
        message: `Zahlungsanfechtung ${dispute.id} ueber ${(dispute.amount / 100).toFixed(2)} ${dispute.currency.toUpperCase()} (${dispute.reason ?? "ohne Grund"})`,
        data: { disputeId: dispute.id, amountCents: dispute.amount, status: dispute.status, reason: dispute.reason ?? null, orderId: values.orderId },
        entity: "dispute",
        entityId: dispute.id,
      });
      return { inserted: true, statusChanged: true, orderId: values.orderId };
    }
  }
  const statusChanged = existing ? existing.status !== dispute.status : false;
  await db
    .update(disputes)
    .set({ ...values, closedAt: closed ? (existing?.closedAt ?? new Date()) : null, updatedAt: new Date() })
    .where(eq(disputes.stripeDisputeId, dispute.id));
  if (statusChanged) {
    await recordEvent({
      kind: "stripe.dispute_updated",
      severity: dispute.status === "lost" ? "critical" : "info",
      message: `Zahlungsanfechtung ${dispute.id}: ${existing?.status ?? "?"} -> ${dispute.status}`,
      data: { disputeId: dispute.id, previousStatus: existing?.status ?? null, status: dispute.status },
      entity: "dispute",
      entityId: dispute.id,
    });
  }
  return { inserted: false, statusChanged, orderId: values.orderId };
}

/** Job stripe.sync_disputes: Upsert in disputes (idempotent ueber stripe_dispute_id). Neue Anfechtungen -> Benachrichtigung. */
export async function syncDisputes(opts?: { since?: Date }): Promise<StripeSyncOutcome> {
  const o = parseControlInput(sinceSchema, opts ?? {});
  if (!isStripeConfigured()) return { status: "not_connected" };
  const since = o.since ?? (await defaultSince("disputes"));
  let count = 0;
  try {
    for await (const dispute of getStripe().disputes.list({ created: { gte: Math.floor(since.getTime() / 1000) }, limit: 100 })) {
      const result = await upsertDisputeFromStripe(dispute);
      if (result.inserted) {
        await notifyAdminSafely("dispute_created", { disputeId: dispute.id, amountCents: dispute.amount, currency: dispute.currency, reason: dispute.reason, orderId: result.orderId });
      }
      count++;
      if (count >= MAX_OBJECTS_PER_SYNC) break;
    }
  } catch (error) {
    throw syncError(error, "disputes");
  }
  return { status: "ok", count };
}

/** Verbindungsstatus fuer Verwaltung und Cashflow (ohne Netzwerkaufruf). */
export function stripeConnection(): { state: "connected" | "not_connected"; mode: "test" | "live" | "unconfigured" } {
  const mode = stripeMode();
  return { state: mode === "unconfigured" ? "not_connected" : "connected", mode };
}
