import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { bankImports, bankTransactions, disputes, orders, payments, payouts, purchaseOrders, stripeBalanceSnapshots } from "@/db/schema";
import { percentOf } from "@/lib/money";
import type { CashflowModule, CashflowSnapshot, ConnectionState } from "@/server/contracts";
import { getLatestBankBalance } from "@/server/bank";
import { loadTaxCenter } from "@/server/control/deps";
import { businessDayKey, startOfBusinessMonth, startOfBusinessYear, startOfNextBusinessDay, zonedMidnight } from "@/server/control/time";
import { parseControlInput } from "@/server/control/validation";
import { stripeMode } from "@/server/payments/client";
import { getSettings } from "@/server/settings";
import { paidF24ForYear } from "@/server/tax-center/paid";

/**
 * Cashflow: getrennte Betraege statt einer einzigen "Kontostand"-Zahl.
 *
 * - bezahlt: Zahlungen der Kunden im Zeitraum (payments)
 * - Stripe ausstehend/verfuegbar: letzte Momentaufnahme (stripe_balance_snapshots, Job stripe.sync_balance)
 * - unterwegs: Auszahlungen pending/in_transit (payouts)
 * - auf dem Konto: Schlusssaldo des letzten Kontoauszugs (Bankimport)
 * - Ruecklagen: offene Lieferantenbestellungen, Erstattungsrisiko, Steuern/Sozialabgaben, Chargebacks, Fixkosten
 * - frei verfuegbar = Bank + Stripe verfuegbar - Ruecklagen
 *
 * Unbekanntes bleibt null und steht in `unknown`. Prognosen sind als solche gekennzeichnet.
 */

/** Stripe-Status offener Anfechtungen (Geld ist zurueckgehalten oder gefaehrdet). */
export const OPEN_DISPUTE_STATUSES = ["warning_needs_response", "warning_under_review", "needs_response", "under_review"];
const PAID_PAYMENT_STATUSES = ["succeeded", "partially_refunded", "refunded"] as const;
const IN_TRANSIT_PAYOUT_STATUSES = ["pending", "in_transit"];
/** Uebermittelte Lieferantenbestellungen (Geld ist zugesagt bzw. abgeflossen). */
const SENT_PO_STATUSES = ["sent", "confirmed", "shipped", "delivered"] as const;
const RISK_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

export type ReserveSource = "tax_center" | "settings" | "not_set";

export type CashflowDetails = CashflowSnapshot & {
  period: { from: Date; to: Date };
  reserves: CashflowSnapshot["reserves"] & {
    /** Offene, noch nicht uebermittelte Lieferantenbestellungen (Waren + Versand). */
    purchaseOrdersCents: number;
    /**
     * Nach dem Stichtag des verwendeten Kontosaldos uebermittelte Lieferantenbestellungen: im Saldo noch nicht
     * enthalten, daher hier abgezogen (0, wenn kein Saldo bekannt ist).
     */
    sentAfterBalanceCents: number;
    /** Davon Chargebacks aus offenen Anfechtungen (Rest: Ruecklagensatz). */
    openDisputesCents: number;
    sources: { tax: ReserveSource; social: ReserveSource };
  };
  /** Gutschriften laut importierten Kontoauszuegen im Zeitraum; null = kein Import. */
  bankCreditsCents: number | null;
  /** Davon Stripe-Auszahlungen (abgeglichen). */
  matchedPayoutCreditsCents: number | null;
  /** Prognose (keine Buchung): Stripe ausstehend + Auszahlungen unterwegs. */
  forecast: { forecast: true; expectedStripeInflowCents: number | null };
  /** Die Momentaufnahme des Stripe-Guthabens ist aelter als 24 Stunden. */
  stripeBalanceStale: boolean;
};

const optsSchema = z
  .object({ from: z.date().optional(), to: z.date().optional() })
  .prefault({})
  .refine((o) => !o.from || !o.to || o.from.getTime() < o.to.getTime(), { message: "from muss vor to liegen" });

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

function stripeConnection(): { state: ConnectionState; livemode: boolean } {
  const mode = stripeMode();
  return { state: mode === "unconfigured" ? "not_connected" : "connected", livemode: mode === "live" };
}

async function reserveFromTaxCenter(kind: "tax" | "social", year: number): Promise<number | null> {
  try {
    const center = await loadTaxCenter();
    if (!center) return null;
    const estimate = kind === "tax" ? await center.estimateTaxReserve(year) : await center.estimateInps(year);
    return estimate.amountCents === null ? null : Math.max(0, Math.round(estimate.amountCents));
  } catch (error) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: "cashflow_tax_center_failed", kind, error: error instanceof Error ? error.message : String(error) }));
    return null;
  }
}

/** Cashflow-Momentaufnahme. Ohne Angabe: Zeitraum = laufender Monat (Europe/Rome) bis jetzt. */
export async function getCashflow(opts?: { from?: Date; to?: Date }): Promise<CashflowDetails> {
  const o = parseControlInput(optsSchema, opts);
  const asOf = new Date();
  const to = o.to ?? asOf;
  const from = o.from ?? startOfBusinessMonth(to);
  const settings = await getSettings();
  const db = await getDb();
  const stripe = stripeConnection();
  const unknown: string[] = [];

  // Von Kunden bezahlt (Zeitraum).
  const [paidRow] = await db
    .select({ sum: sql<number>`coalesce(sum(${payments.amountCents}), 0)` })
    .from(payments)
    .where(and(inArray(payments.status, [...PAID_PAYMENT_STATUSES]), eq(payments.livemode, stripe.livemode), gte(payments.createdAt, from), lt(payments.createdAt, to)));
  const paidCents = num(paidRow?.sum);

  // Stripe-Guthaben (letzte Momentaufnahme des aktuellen Modus).
  let pendingCents: number | null = null;
  let availableCents: number | null = null;
  let balanceTakenAt: Date | null = null;
  let inTransitCents: number | null = null;
  if (stripe.state === "connected") {
    const [snapshot] = await db
      .select()
      .from(stripeBalanceSnapshots)
      .where(eq(stripeBalanceSnapshots.livemode, stripe.livemode))
      .orderBy(desc(stripeBalanceSnapshots.takenAt))
      .limit(1);
    if (snapshot) {
      pendingCents = snapshot.pendingCents;
      availableCents = snapshot.availableCents;
      balanceTakenAt = snapshot.takenAt;
    }
    const [transit] = await db
      .select({ sum: sql<number>`coalesce(sum(${payouts.amountCents}), 0)` })
      .from(payouts)
      .where(and(eq(payouts.livemode, stripe.livemode), inArray(payouts.status, IN_TRANSIT_PAYOUT_STATUSES)));
    inTransitCents = num(transit?.sum);
  }
  if (pendingCents === null) unknown.push("pendingCents");
  if (availableCents === null) unknown.push("availableCents");
  if (inTransitCents === null) unknown.push("inTransitCents");

  // Bank: Schlusssaldo des letzten Kontoauszugs und Gutschriften im Zeitraum.
  const balance = await getLatestBankBalance();
  const inBankCents = balance?.balanceCents ?? null;
  if (inBankCents === null) unknown.push("inBankCents");
  const [lastImport] = await db.select({ createdAt: bankImports.createdAt }).from(bankImports).orderBy(desc(bankImports.createdAt)).limit(1);
  const fromKey = businessDayKey(from);
  const toKey = businessDayKey(to);
  let bankCreditsCents: number | null = null;
  let matchedPayoutCreditsCents: number | null = null;
  if (lastImport) {
    const [credits] = await db
      .select({
        all: sql<number>`coalesce(sum(${bankTransactions.amountCents}) filter (where ${bankTransactions.amountCents} > 0), 0)`,
        payouts: sql<number>`coalesce(sum(${bankTransactions.amountCents}) filter (where ${bankTransactions.amountCents} > 0 and ${bankTransactions.matchedPayoutId} is not null), 0)`,
      })
      .from(bankTransactions)
      .where(and(gte(bankTransactions.bookingDate, fromKey), sql`${bankTransactions.bookingDate} <= ${toKey}`));
    bankCreditsCents = num(credits?.all);
    matchedPayoutCreditsCents = num(credits?.payouts);
  }

  // Ruecklagen.
  const year = Number(toKey.slice(0, 4));
  const yearStart = startOfBusinessYear(to);
  const [revenue] = await db
    .select({
      net: sql<number>`coalesce(sum(${orders.itemsNetCents} + ${orders.shippingNetCents} - ${orders.discountNetCents}), 0)`,
      refundedNet: sql<number>`coalesce(sum(case when ${orders.totalCents} > 0 then (${orders.refundedCents}::bigint * (${orders.totalCents} - ${orders.taxCents})) / ${orders.totalCents} else 0 end), 0)`,
    })
    .from(orders)
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, yearStart), lt(orders.paidAt, to)));
  const netRevenueYtd = Math.max(0, num(revenue?.net) - num(revenue?.refundedNet));
  // Bereits gezahlt (F24-Entwuerfe "extern bezahlt") fuer das Bezugsjahr: nur Einkommensteuer bzw. INPS dieses Jahres.
  // IVA, Bollo und Saldi anderer Jahre mindern die Ruecklage nicht.
  const paidForYear = await paidF24ForYear(year);
  const r = settings.reserves;
  let taxSource: ReserveSource = "not_set";
  let taxCents = 0;
  const taxFromCenter = await reserveFromTaxCenter("tax", year);
  if (taxFromCenter !== null) {
    taxSource = "tax_center";
    taxCents = taxFromCenter;
  } else if (r.taxReserveBp > 0) {
    taxSource = "settings";
    taxCents = percentOf(netRevenueYtd, r.taxReserveBp);
  }
  taxCents = Math.max(0, taxCents - Math.max(0, paidForYear.incomeTaxCents));

  let socialSource: ReserveSource = "not_set";
  let socialCents = 0;
  const socialFromCenter = await reserveFromTaxCenter("social", year);
  if (socialFromCenter !== null) {
    socialSource = "tax_center";
    socialCents = socialFromCenter;
  } else if (r.socialReserveBp > 0) {
    socialSource = "settings";
    socialCents = percentOf(netRevenueYtd, r.socialReserveBp);
  }
  socialCents = Math.max(0, socialCents - Math.max(0, paidForYear.inpsCents));

  const riskFrom = new Date(to.getTime() - RISK_WINDOW_DAYS * DAY_MS);
  const [recentPaid] = await db
    .select({ sum: sql<number>`coalesce(sum(${payments.amountCents}), 0)` })
    .from(payments)
    .where(and(inArray(payments.status, [...PAID_PAYMENT_STATUSES]), eq(payments.livemode, stripe.livemode), gte(payments.createdAt, riskFrom), lt(payments.createdAt, to)));
  const recentPaidCents = num(recentPaid?.sum);
  const refundCents = percentOf(recentPaidCents, r.refundReserveBp);

  const [openDisputes] = await db
    .select({ sum: sql<number>`coalesce(sum(${disputes.amountCents}), 0)` })
    .from(disputes)
    .leftJoin(payments, eq(payments.id, disputes.paymentId))
    // Modus ueber die Zahlung; ohne verknuepfte Zahlung unbekannt -> vorsichtshalber mitgezaehlt.
    .where(and(inArray(disputes.status, OPEN_DISPUTE_STATUSES), or(isNull(payments.id), eq(payments.livemode, stripe.livemode))));
  const openDisputesCents = num(openDisputes?.sum);
  const chargebackCents = openDisputesCents + percentOf(recentPaidCents, r.chargebackReserveBp);
  const fixedCostsCents = r.fixedCostsMonthlyCents;

  const [openPos] = await db
    .select({ sum: sql<number>`coalesce(sum(${purchaseOrders.costCents} + ${purchaseOrders.shippingCostCents}), 0)` })
    .from(purchaseOrders)
    .innerJoin(orders, eq(orders.id, purchaseOrders.orderId))
    .where(and(inArray(purchaseOrders.status, ["pending", "failed"]), notInArray(orders.status, ["cancelled", "refunded"])));
  const purchaseOrdersCents = num(openPos?.sum);

  // Nach dem Stichtag des Kontosaldos uebermittelte Bestellungen sind im Saldo noch nicht enthalten.
  let sentAfterBalanceCents = 0;
  if (balance) {
    const [y, m, d] = balance.date.split("-").map(Number);
    const endOfBalanceDay = startOfNextBusinessDay(zonedMidnight(y ?? 1970, m ?? 1, d ?? 1));
    const cutoff = balance.importedAt.getTime() < endOfBalanceDay.getTime() ? balance.importedAt : endOfBalanceDay;
    const [sentPos] = await db
      .select({ sum: sql<number>`coalesce(sum(${purchaseOrders.costCents} + ${purchaseOrders.shippingCostCents}), 0)` })
      .from(purchaseOrders)
      .where(and(inArray(purchaseOrders.status, [...SENT_PO_STATUSES]), isNotNull(purchaseOrders.sentAt), gte(purchaseOrders.sentAt, cutoff)));
    sentAfterBalanceCents = num(sentPos?.sum);
  }

  const configured = taxSource !== "not_set" && socialSource !== "not_set";
  if (!configured) unknown.push("reserves");
  const totalCents = taxCents + socialCents + refundCents + chargebackCents + fixedCostsCents + purchaseOrdersCents + sentAfterBalanceCents;

  // Frei verfuegbar nur, wenn alle Quellen bekannt sind (keine geschoente Zahl).
  const freeCents = availableCents !== null && inBankCents !== null && configured ? availableCents + inBankCents - totalCents : null;
  if (freeCents === null) unknown.push("freeCents");

  return {
    asOf,
    period: { from, to },
    paidCents,
    pendingCents,
    availableCents,
    inTransitCents,
    inBankCents,
    reserves: {
      taxCents,
      socialCents,
      refundCents,
      chargebackCents,
      fixedCostsCents,
      purchaseOrdersCents,
      sentAfterBalanceCents,
      openDisputesCents,
      totalCents,
      configured,
      sources: { tax: taxSource, social: socialSource },
    },
    freeCents,
    sources: { stripe: stripe.state, balanceTakenAt, bankImportedAt: balance?.importedAt ?? lastImport?.createdAt ?? null },
    unknown,
    bankCreditsCents,
    matchedPayoutCreditsCents,
    forecast: { forecast: true, expectedStripeInflowCents: pendingCents !== null && inTransitCents !== null ? pendingCents + inTransitCents : null },
    stripeBalanceStale: balanceTakenAt !== null && asOf.getTime() - balanceTakenAt.getTime() > DAY_MS,
  };
}

const _contract: CashflowModule = { getCashflow };
void _contract;
