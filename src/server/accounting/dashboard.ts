import "server-only";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { expenses, ledgerEntries, purchaseOrders } from "@/db/schema";
import { percentOf } from "@/lib/money";
import { DomainError, type TaxRegime } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { lockedPeriodsBetween } from "./periods";
import { costOf, parseInput } from "./shared";

/**
 * Finanzdashboard: Kennzahlen aus dem Journal je Tag, Woche, Monat oder Jahr.
 * Alle Betraege in Cent. Kosten sind positive Aufwaende; im regime ordinario ohne abziehbare Vorsteuer,
 * im regime forfettario brutto (IVA auf Eingangsrechnungen ist dort Aufwand) - wie die GuV.
 */

export const DASHBOARD_GRANULARITIES = ["day", "week", "month", "year"] as const;
export type DashboardGranularity = (typeof DASHBOARD_GRANULARITIES)[number];

/** Gruppen der Ausgabenkategorien (Freitext) fuer das Dashboard. */
export type ExpenseGroup = "advertising" | "software_hosting" | "other";

export type FinanceFigures = {
  /** Verkaeufe brutto (inkl. IVA), vor Erstattungen. */
  grossSalesCents: number;
  /** Erstattungen/Gutschriften brutto (positiver Betrag). */
  refundsCents: number;
  /** Umsatz brutto nach Erstattungen. */
  grossRevenueCents: number;
  /** Umsatz netto (ohne IVA) nach Erstattungen. */
  netRevenueCents: number;
  /** Ausgewiesene Umsatzsteuer (IVA bzw. OSS-IVA) nach Erstattungen. */
  outputVatCents: number;
  /** Wareneinkauf bei Lieferanten (supplier_cost, enthaelt vom Lieferanten berechneten Versand). */
  purchaseCostCents: number;
  /** Separat gebuchte Versandkosten (shipping_cost). */
  shippingCostCents: number;
  stripeFeeCents: number;
  /** Ausgaben nach Kategoriegruppe. */
  advertisingCents: number;
  softwareHostingCents: number;
  /** Uebrige Ausgaben und sonstige Buchungen (type other). */
  otherExpensesCents: number;
  /** Deckungsbeitrag = Umsatz netto - Wareneinkauf - Versand - Stripe-Gebuehren. */
  contributionMarginCents: number;
  /** Betriebsergebnis = Deckungsbeitrag - Werbung - Software/Hosting - sonstige Ausgaben (vor Steuern und Beitraegen). */
  operatingResultCents: number;
};

export type FinanceBucket = FinanceFigures & { key: string; from: string; to: string };

export type FinanceDashboard = {
  from: string;
  to: string;
  granularity: DashboardGranularity;
  regime: TaxRegime;
  costsNetOfVat: boolean;
  totals: FinanceFigures;
  buckets: FinanceBucket[];
  /** Ausgaben je Kategorie (Freitext) im Zeitraum; null = Kategorie unbekannt (z. B. geloeschte Ausgabe). */
  expenseCategories: { category: string | null; group: ExpenseGroup; cents: number }[];
  /** Offene Lieferantenbestellungen (Status ausstehend, uebermittelt, bestaetigt) - Stand jetzt, unabhaengig vom Zeitraum. */
  openLiabilities: { cents: number; count: number; asOf: Date };
  /** Geschaetzte Steuerruecklage fuer den Zeitraum; null = nicht ermittelbar. Immer eine Schaetzung. */
  taxReserve: { estimate: true; cents: number | null; basis: "configured_rate" | "forfettario_estimate" | null; rateBp: number | null };
  /** Gesperrte Monate im Zeitraum ("YYYY-MM"). */
  lockedPeriods: string[];
  entryCount: number;
  unknown: string[];
};

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const querySchema = z.object({ from: isoDateSchema, to: isoDateSchema, granularity: z.enum(DASHBOARD_GRANULARITIES) });

/** Hoechstzahl der Spalten/Zeilen, damit eine Tagesansicht ueber Jahre die Seite nicht sprengt. */
export const MAX_BUCKETS = 400;

const ADVERTISING = /(werb|marketing|pubblicit|advert|ads\b|anzeig|inserz|promo|sponsor|social media)/i;
const SOFTWARE_HOSTING = /(software|hosting|server|cloud|saas|domain|dominio|abonnement|abbonament|licen[sz]|app\b|plugin|e-?mail-dienst|vps)/i;

/** Ordnet eine Ausgabenkategorie (Freitext) einer Gruppe zu. */
export function expenseGroupOf(category: string | null | undefined): ExpenseGroup {
  if (!category) return "other";
  if (ADVERTISING.test(category)) return "advertising";
  if (SOFTWARE_HOSTING.test(category)) return "software_hosting";
  return "other";
}

const pad2 = (n: number): string => String(n).padStart(2, "0");
const toIso = (d: Date): string => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
const fromIso = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

/** ISO-Woche ("YYYY-Www") eines Tages. */
export function isoWeekKey(iso: string): string {
  const date = fromIso(iso);
  const day = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  const thursday = new Date(date.getTime() + (4 - day) * 86_400_000);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${pad2(week)}`;
}

/** Schluessel des Zeitabschnitts eines Tages. */
export function bucketKey(iso: string, granularity: DashboardGranularity): string {
  switch (granularity) {
    case "day":
      return iso;
    case "week":
      return isoWeekKey(iso);
    case "month":
      return iso.slice(0, 7);
    case "year":
      return iso.slice(0, 4);
  }
}

/** Zeitabschnitte des Zeitraums in aufsteigender Reihenfolge, jeweils auf den Zeitraum begrenzt. */
export function bucketsInRange(from: string, to: string, granularity: DashboardGranularity): { key: string; from: string; to: string }[] {
  const out: { key: string; from: string; to: string }[] = [];
  const end = fromIso(to).getTime();
  for (let t = fromIso(from).getTime(); t <= end; t += 86_400_000) {
    const iso = toIso(new Date(t));
    const key = bucketKey(iso, granularity);
    const last = out[out.length - 1];
    if (last && last.key === key) last.to = iso;
    else {
      if (out.length >= MAX_BUCKETS) throw new DomainError("invalid_period", "Zu viele Zeitabschnitte - bitte groebere Ansicht waehlen", { granularity });
      out.push({ key, from: iso, to: iso });
    }
  }
  return out;
}

export function emptyFigures(): FinanceFigures {
  return {
    grossSalesCents: 0,
    refundsCents: 0,
    grossRevenueCents: 0,
    netRevenueCents: 0,
    outputVatCents: 0,
    purchaseCostCents: 0,
    shippingCostCents: 0,
    stripeFeeCents: 0,
    advertisingCents: 0,
    softwareHostingCents: 0,
    otherExpensesCents: 0,
    contributionMarginCents: 0,
    operatingResultCents: 0,
  };
}

function finish(f: FinanceFigures): void {
  f.grossRevenueCents = f.grossSalesCents - f.refundsCents;
  f.contributionMarginCents = f.netRevenueCents - f.purchaseCostCents - f.shippingCostCents - f.stripeFeeCents;
  f.operatingResultCents = f.contributionMarginCents - f.advertisingCents - f.softwareHostingCents - f.otherExpensesCents;
}

type Row = {
  date: string;
  type: string;
  amountCents: number;
  vatCents: number;
  /** Steuerland der Buchung (bei Kosten: Lieferantenland); nur italienische Vorsteuer ist abziehbar. */
  country: string | null;
  category: string | null;
  expenseId: string | null;
};

/** Rechnet eine Journalzeile in die Kennzahlen ein (rein, fuer Tests exportiert). */
export function applyRow(f: FinanceFigures, row: Row, costsNetOfVat: boolean): void {
  const cost = costOf(row, costsNetOfVat);
  switch (row.type) {
    case "sale":
      f.grossSalesCents += row.amountCents;
      f.netRevenueCents += row.amountCents - row.vatCents;
      f.outputVatCents += row.vatCents;
      break;
    case "refund":
      f.refundsCents += -row.amountCents;
      f.netRevenueCents += row.amountCents - row.vatCents;
      f.outputVatCents += row.vatCents;
      break;
    case "supplier_cost":
      f.purchaseCostCents += cost;
      break;
    case "shipping_cost":
      f.shippingCostCents += cost;
      break;
    case "stripe_fee":
      f.stripeFeeCents += cost;
      break;
    case "expense": {
      const group = expenseGroupOf(row.category);
      if (group === "advertising") f.advertisingCents += cost;
      else if (group === "software_hosting") f.softwareHostingCents += cost;
      else f.otherExpensesCents += cost;
      break;
    }
    case "other":
      f.otherExpensesCents += cost;
      break;
    default:
      // tax_payment, payout: keine Betriebsausgaben bzw. reine Geldbewegungen.
      break;
  }
}

const OPEN_PO_STATUSES = ["pending", "sent", "confirmed"] as const;

/** Kennzahlen des Zeitraums je Zeitabschnitt. */
export async function getFinanceDashboard(query: { from: string; to: string; granularity: DashboardGranularity }): Promise<FinanceDashboard> {
  const q = parseInput(querySchema, query);
  if (q.from > q.to) throw new DomainError("invalid_period", "from liegt nach to", { from: q.from, to: q.to });
  const ranges = bucketsInRange(q.from, q.to, q.granularity);
  const settings = await getSettings();
  const regime = settings.tax.regime;
  const costsNetOfVat = regime === "ordinario";
  const db = await getDb();

  const rows = await db
    .select({
      date: ledgerEntries.date,
      type: ledgerEntries.type,
      amountCents: ledgerEntries.amountCents,
      vatCents: ledgerEntries.vatCents,
      country: ledgerEntries.country,
      expenseId: ledgerEntries.expenseId,
      category: expenses.category,
    })
    .from(ledgerEntries)
    .leftJoin(expenses, eq(expenses.id, ledgerEntries.expenseId))
    .where(and(gte(ledgerEntries.date, q.from), lte(ledgerEntries.date, q.to)));

  const totals = emptyFigures();
  const buckets = new Map<string, FinanceBucket>(ranges.map((r) => [r.key, { ...r, ...emptyFigures() }]));
  const categories = new Map<string, { category: string | null; group: ExpenseGroup; cents: number }>();
  for (const row of rows) {
    applyRow(totals, row, costsNetOfVat);
    const bucket = buckets.get(bucketKey(row.date, q.granularity));
    if (bucket) applyRow(bucket, row, costsNetOfVat);
    if (row.type === "expense") {
      const key = row.category ?? "\u0000";
      const entry = categories.get(key) ?? { category: row.category, group: expenseGroupOf(row.category), cents: 0 };
      entry.cents += costOf(row, costsNetOfVat);
      categories.set(key, entry);
    }
  }
  finish(totals);
  for (const bucket of buckets.values()) finish(bucket);

  const openPos = await db
    .select({ costCents: purchaseOrders.costCents, shippingCostCents: purchaseOrders.shippingCostCents })
    .from(purchaseOrders)
    .where(inArray(purchaseOrders.status, [...OPEN_PO_STATUSES]));

  const unknown: string[] = [];
  let taxReserve: FinanceDashboard["taxReserve"];
  const base = Math.max(0, totals.netRevenueCents);
  if (settings.reserves.taxReserveBp > 0) {
    taxReserve = { estimate: true, cents: percentOf(base, settings.reserves.taxReserveBp), basis: "configured_rate", rateBp: settings.reserves.taxReserveBp };
  } else if (regime === "forfettario") {
    // Einkommen = Umsatz x Rentabilitaetskoeffizient; darauf die imposta sostitutiva (ohne Abzug der INPS-Beitraege -> eher zu hoch).
    const taxable = percentOf(base, settings.tax.forfettarioCoefficientBp);
    taxReserve = { estimate: true, cents: percentOf(taxable, settings.tax.forfettarioSubstituteTaxBp), basis: "forfettario_estimate", rateBp: settings.tax.forfettarioSubstituteTaxBp };
  } else {
    taxReserve = { estimate: true, cents: null, basis: null, rateBp: null };
    unknown.push("taxReserve");
  }

  return {
    from: q.from,
    to: q.to,
    granularity: q.granularity,
    regime,
    costsNetOfVat,
    totals,
    buckets: [...buckets.values()],
    expenseCategories: [...categories.values()].filter((c) => c.cents !== 0).sort((a, b) => b.cents - a.cents),
    openLiabilities: { cents: openPos.reduce((s, p) => s + p.costCents + p.shippingCostCents, 0), count: openPos.length, asOf: new Date() },
    taxReserve,
    lockedPeriods: await lockedPeriodsBetween(q.from, q.to),
    entryCount: rows.length,
    unknown,
  };
}
