import "server-only";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { disputes, orders, payments, payouts, stripeBalanceSnapshots } from "@/db/schema";
import type { StripeAccountModule } from "@/server/contracts";
import { startOfBusinessMonth } from "@/server/control/time";
import { stripeMode } from "@/server/payments/client";
import { syncBalance, syncDisputes, syncPayouts } from "./sync";
import "./jobs";

/**
 * Stripe-Konto (Verwaltung): Guthaben, Auszahlungen, Anfechtungen, Gebuehren - gespiegelt aus der Stripe-API
 * (Jobs stripe.sync_*) und den Webhooks payout.* / charge.dispute.* (Modul payments).
 */

export { syncBalance, syncPayouts, syncDisputes, upsertPayoutFromStripe, upsertDisputeFromStripe, stripeConnection, INITIAL_SYNC_DAYS } from "./sync";
export { scheduleStripeSyncs, BALANCE_SYNC_MINUTES, PAYOUT_SYNC_MINUTES } from "./jobs";

export type PayoutView = typeof payouts.$inferSelect;
export type DisputeView = typeof disputes.$inferSelect & { orderNumber: string | null };
export type BalanceSnapshotView = typeof stripeBalanceSnapshots.$inferSelect;

export type StripeAccountOverview = {
  mode: "test" | "live" | "unconfigured";
  latestBalance: BalanceSnapshotView | null;
  /** Letzte Momentaufnahme aelter als 24 Stunden. */
  balanceStale: boolean;
  /** Verlauf des verfuegbaren Guthabens (je Tag die letzte Momentaufnahme, max. 30 Tage). */
  balanceHistory: { day: string; availableCents: number; pendingCents: number }[];
  payouts: PayoutView[];
  payoutCounts: { inTransit: number; paid: number; failed: number; unmatched: number };
  disputes: DisputeView[];
  openDisputes: { count: number; amountCents: number };
  fees: {
    /** Gebuehren je Monat (letzte 12 Monate, Zahlungsdatum) aus den Balance-Transaktionen. */
    byMonth: { month: string; feeCents: number; payments: number }[];
    monthToDateCents: number;
    /** Zahlungen ohne nachgeladene Gebuehr (Job payments.sync_fee noch offen) - Summe daher unvollstaendig. */
    paymentsWithoutFee: number;
  };
};

const OPEN_DISPUTES = ["warning_needs_response", "warning_under_review", "needs_response", "under_review"];

/** Daten der Stripe-Seite (nur Datenbank, kein Netzwerkaufruf). */
export async function getStripeAccountOverview(now: Date = new Date()): Promise<StripeAccountOverview> {
  const mode = stripeMode();
  const livemode = mode === "live";
  const db = await getDb();
  const [latestBalance] = await db
    .select()
    .from(stripeBalanceSnapshots)
    .where(eq(stripeBalanceSnapshots.livemode, livemode))
    .orderBy(desc(stripeBalanceSnapshots.takenAt))
    .limit(1);
  const history = await db
    .select({
      day: sql<string>`to_char(${stripeBalanceSnapshots.takenAt} at time zone 'Europe/Rome', 'YYYY-MM-DD')`,
      availableCents: stripeBalanceSnapshots.availableCents,
      pendingCents: stripeBalanceSnapshots.pendingCents,
      takenAt: stripeBalanceSnapshots.takenAt,
    })
    .from(stripeBalanceSnapshots)
    .where(and(eq(stripeBalanceSnapshots.livemode, livemode), gte(stripeBalanceSnapshots.takenAt, new Date(now.getTime() - 30 * 86_400_000))))
    .orderBy(stripeBalanceSnapshots.takenAt);
  const byDay = new Map<string, { day: string; availableCents: number; pendingCents: number }>();
  for (const h of history) byDay.set(h.day, { day: h.day, availableCents: h.availableCents, pendingCents: h.pendingCents });

  const payoutRows = await db.select().from(payouts).where(eq(payouts.livemode, livemode)).orderBy(desc(payouts.createdAtStripe)).limit(25);
  const counts = await db
    .select({ status: payouts.status, n: count() })
    .from(payouts)
    .where(eq(payouts.livemode, livemode))
    .groupBy(payouts.status);
  const [unmatched] = await db
    .select({ n: count() })
    .from(payouts)
    .where(and(eq(payouts.livemode, livemode), eq(payouts.status, "paid"), isNull(payouts.bankTransactionId)));
  const statusCount = (statuses: string[]) => counts.filter((c) => statuses.includes(c.status)).reduce((s, c) => s + Number(c.n), 0);

  const disputeRows = await db
    .select({ d: disputes, orderNumber: orders.number })
    .from(disputes)
    .leftJoin(orders, eq(orders.id, disputes.orderId))
    .orderBy(desc(disputes.createdAtStripe))
    .limit(25);
  const [open] = await db
    .select({ n: count(), sum: sql<number>`coalesce(sum(${disputes.amountCents}), 0)` })
    .from(disputes)
    .where(inArray(disputes.status, OPEN_DISPUTES));

  const yearAgo = new Date(now.getTime() - 366 * 86_400_000);
  const feeRows = await db
    .select({
      month: sql<string>`to_char(${payments.createdAt} at time zone 'Europe/Rome', 'YYYY-MM')`,
      fee: sql<number>`coalesce(sum(${payments.feeCents}), 0)`,
      n: count(),
    })
    .from(payments)
    .where(and(isNotNull(payments.feeCents), eq(payments.livemode, livemode), gte(payments.createdAt, yearAgo)))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const [mtd] = await db
    .select({ fee: sql<number>`coalesce(sum(${payments.feeCents}), 0)` })
    .from(payments)
    .where(and(isNotNull(payments.feeCents), eq(payments.livemode, livemode), gte(payments.createdAt, startOfBusinessMonth(now))));
  const [withoutFee] = await db
    .select({ n: count() })
    .from(payments)
    .where(and(isNull(payments.feeCents), eq(payments.livemode, livemode), inArray(payments.status, ["succeeded", "partially_refunded", "refunded"])));

  return {
    mode,
    latestBalance: latestBalance ?? null,
    balanceStale: latestBalance ? now.getTime() - latestBalance.takenAt.getTime() > 86_400_000 : false,
    balanceHistory: [...byDay.values()],
    payouts: payoutRows,
    payoutCounts: { inTransit: statusCount(["pending", "in_transit"]), paid: statusCount(["paid"]), failed: statusCount(["failed", "canceled"]), unmatched: Number(unmatched?.n ?? 0) },
    disputes: disputeRows.map((r) => ({ ...r.d, orderNumber: r.orderNumber })),
    openDisputes: { count: Number(open?.n ?? 0), amountCents: Number(open?.sum ?? 0) },
    fees: {
      byMonth: feeRows.map((r) => ({ month: r.month, feeCents: Number(r.fee), payments: Number(r.n) })),
      monthToDateCents: Number(mtd?.fee ?? 0),
      paymentsWithoutFee: Number(withoutFee?.n ?? 0),
    },
  };
}

const _contract: StripeAccountModule = { syncBalance, syncPayouts, syncDisputes };
void _contract;
