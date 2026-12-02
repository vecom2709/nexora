import "server-only";
import { enqueueJob, registerJobHandler, registerRecurringTask } from "@/server/jobs";
import { isStripeConfigured } from "@/server/payments/client";
import { syncBalance, syncDisputes, syncPayouts } from "./sync";

/**
 * Jobs des Stripe-Kontos. Wird von ./index.ts geladen (Worker/Cron ueber src/server/jobs/extensions.ts).
 * Ohne Stripe-Schluessel reiht die wiederkehrende Aufgabe nichts ein - keine Fehlerflut.
 */

/** Takt der wiederkehrenden Abgleiche in Minuten. */
export const BALANCE_SYNC_MINUTES = 30;
export const PAYOUT_SYNC_MINUTES = 60;

function slot(now: Date, minutes: number): string {
  const ms = minutes * 60_000;
  return new Date(Math.floor(now.getTime() / ms) * ms).toISOString().slice(0, 16);
}

registerJobHandler("stripe.sync_balance", async () => {
  await syncBalance();
});

registerJobHandler("stripe.sync_payouts", async ({ since }) => {
  const result = await syncPayouts({ since: since ? new Date(since) : undefined });
  if (result.status === "ok") {
    // Neue/aktualisierte Auszahlungen gleich mit den importierten Kontoauszuegen abgleichen.
    const bank = await import("@/server/bank");
    await bank.reconcile({ actorId: null });
  }
});

registerJobHandler("stripe.sync_disputes", async ({ since }) => {
  await syncDisputes({ since: since ? new Date(since) : undefined });
});

/** Planung je Minute (scheduleRecurring); idempotent ueber dedupeKey je Zeitfenster. */
export async function scheduleStripeSyncs(now: Date): Promise<number> {
  if (!isStripeConfigured()) return 0;
  await enqueueJob("stripe.sync_balance", {}, { dedupeKey: `stripe.sync_balance:${slot(now, BALANCE_SYNC_MINUTES)}`, maxAttempts: 3 });
  await enqueueJob("stripe.sync_payouts", {}, { dedupeKey: `stripe.sync_payouts:${slot(now, PAYOUT_SYNC_MINUTES)}`, maxAttempts: 3 });
  await enqueueJob("stripe.sync_disputes", {}, { dedupeKey: `stripe.sync_disputes:${slot(now, PAYOUT_SYNC_MINUTES)}`, maxAttempts: 3 });
  return 3;
}

registerRecurringTask("stripe.account_sync", scheduleStripeSyncs);
