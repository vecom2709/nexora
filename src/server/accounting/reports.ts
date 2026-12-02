import "server-only";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { getDb } from "@/db";
import { invoices, ledgerEntries } from "@/db/schema";
import { percentOf } from "@/lib/money";
import type { TaxRegime } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import type { LedgerType } from "./ledger";
import {
  DOMESTIC_TREATMENTS,
  OSS_TREATMENTS,
  costOf,
  isDeductibleInputVat,
  monthKey,
  monthsInRange,
  parseInput,
  quarterKey,
  quarterRange,
  toDateRange,
  yearRange,
  type DateRange,
} from "./shared";

type LedgerRow = typeof ledgerEntries.$inferSelect;

async function loadLedger(range: DateRange, types?: LedgerType[]): Promise<LedgerRow[]> {
  const db = await getDb();
  const conditions = [gte(ledgerEntries.date, range.from), lte(ledgerEntries.date, range.to)];
  if (types && types.length > 0) conditions.push(inArray(ledgerEntries.type, types));
  return db
    .select()
    .from(ledgerEntries)
    .where(and(...conditions))
    .orderBy(ledgerEntries.date, ledgerEntries.createdAt);
}

const yearSchema = z.number().int().min(2000).max(2200);

/* ------------------------------------------------------------------ */
/* OSS-Quartalsmeldung                                                 */
/* ------------------------------------------------------------------ */

export type OssReportRow = {
  /** Bestimmungsland (ISO). */
  country: string;
  /** Laendercode der OSS-Erklaerung (Griechenland = "EL"). */
  ossCountryCode: string;
  rateBp: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
};

export type OssReport = {
  year: number;
  quarter: number;
  from: string;
  to: string;
  rows: OssReportRow[];
  totalNetCents: number;
  totalVatCents: number;
};

/**
 * OSS-Meldung: je Bestimmungsland und Steuersatz Netto und IVA aller OSS-Umsaetze des Quartals,
 * abzueglich der im Quartal ausgestellten Gutschriften (negative Journalbuchungen type refund).
 */
export async function getOssReport(year: number, quarter: number): Promise<OssReport> {
  const input = parseInput(z.object({ year: yearSchema, quarter: z.number().int().min(1).max(4) }), { year, quarter });
  const range = quarterRange(input.year, input.quarter);
  const rows = await loadLedger(range, ["sale", "refund"]);
  const groups = new Map<string, OssReportRow>();
  for (const row of rows) {
    if (!row.taxTreatment || !OSS_TREATMENTS.includes(row.taxTreatment) || !row.country) continue;
    const rateBp = row.vatRateBp ?? 0;
    const key = `${row.country}|${rateBp}`;
    const group = groups.get(key) ?? {
      country: row.country,
      ossCountryCode: row.country === "GR" ? "EL" : row.country,
      rateBp,
      netCents: 0,
      vatCents: 0,
      grossCents: 0,
    };
    group.netCents += row.amountCents - row.vatCents;
    group.vatCents += row.vatCents;
    group.grossCents += row.amountCents;
    groups.set(key, group);
  }
  const result = [...groups.values()]
    .filter((g) => g.netCents !== 0 || g.vatCents !== 0)
    .sort((a, b) => (a.country === b.country ? a.rateBp - b.rateBp : a.country.localeCompare(b.country)));
  return {
    year: input.year,
    quarter: input.quarter,
    from: range.from,
    to: range.to,
    rows: result,
    totalNetCents: result.reduce((s, r) => s + r.netCents, 0),
    totalVatCents: result.reduce((s, r) => s + r.vatCents, 0),
  };
}

/* ------------------------------------------------------------------ */
/* Registro dei corrispettivi                                          */
/* ------------------------------------------------------------------ */

export type CorrispettiviRow = {
  date: string;
  taxTreatment: string;
  /** Land, dessen IVA enthalten ist. */
  country: string;
  rateBp: number;
  /** Tageseinnahmen brutto vor Erstattungen. */
  salesGrossCents: number;
  /** Erstattungen des Tages (positiver Betrag). */
  refundsGrossCents: number;
  /** Tagessumme nach Erstattungen. */
  netCents: number;
  vatCents: number;
  grossCents: number;
};

export type CorrispettiviRegister = {
  from: string;
  to: string;
  rows: CorrispettiviRow[];
  totalNetCents: number;
  totalVatCents: number;
  totalGrossCents: number;
};

/**
 * Corrispettivi-Register: Tagessummen der B2C-Verkaeufe ohne Rechnung (Dokumenttyp receipt) je Steuersatz,
 * einschliesslich der Erstattungen zu solchen Belegen.
 */
export async function getCorrispettiviRegister(from: Date, to: Date): Promise<CorrispettiviRegister> {
  const range = toDateRange(from, to);
  const db = await getDb();
  const origin = alias(invoices, "origin");
  const rows = await db
    .select({
      date: ledgerEntries.date,
      type: ledgerEntries.type,
      amountCents: ledgerEntries.amountCents,
      vatCents: ledgerEntries.vatCents,
      vatRateBp: ledgerEntries.vatRateBp,
      country: ledgerEntries.country,
      taxTreatment: ledgerEntries.taxTreatment,
      documentType: invoices.type,
      originType: origin.type,
    })
    .from(ledgerEntries)
    .innerJoin(invoices, eq(ledgerEntries.invoiceId, invoices.id))
    .leftJoin(origin, eq(invoices.relatedInvoiceId, origin.id))
    .where(and(gte(ledgerEntries.date, range.from), lte(ledgerEntries.date, range.to), inArray(ledgerEntries.type, ["sale", "refund"])))
    .orderBy(ledgerEntries.date);

  const groups = new Map<string, CorrispettiviRow>();
  for (const row of rows) {
    const isReceiptSale = row.type === "sale" && row.documentType === "receipt";
    const isReceiptRefund = row.type === "refund" && row.documentType === "credit_note" && row.originType === "receipt";
    if (!isReceiptSale && !isReceiptRefund) continue;
    const rateBp = row.vatRateBp ?? 0;
    const taxTreatment = row.taxTreatment ?? "";
    const country = row.country ?? "";
    const key = `${row.date}|${taxTreatment}|${country}|${rateBp}`;
    const group = groups.get(key) ?? {
      date: row.date,
      taxTreatment,
      country,
      rateBp,
      salesGrossCents: 0,
      refundsGrossCents: 0,
      netCents: 0,
      vatCents: 0,
      grossCents: 0,
    };
    if (isReceiptSale) group.salesGrossCents += row.amountCents;
    else group.refundsGrossCents += -row.amountCents;
    group.netCents += row.amountCents - row.vatCents;
    group.vatCents += row.vatCents;
    group.grossCents += row.amountCents;
    groups.set(key, group);
  }
  const result = [...groups.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.taxTreatment.localeCompare(b.taxTreatment) || a.country.localeCompare(b.country) || a.rateBp - b.rateBp,
  );
  return {
    from: range.from,
    to: range.to,
    rows: result,
    totalNetCents: result.reduce((s, r) => s + r.netCents, 0),
    totalVatCents: result.reduce((s, r) => s + r.vatCents, 0),
    totalGrossCents: result.reduce((s, r) => s + r.grossCents, 0),
  };
}

/* ------------------------------------------------------------------ */
/* IVA-Liquidation (regime ordinario)                                  */
/* ------------------------------------------------------------------ */

const COST_TYPES: LedgerType[] = ["supplier_cost", "shipping_cost", "stripe_fee", "expense", "other"];

export type VatPeriod = { period: string; debitCents: number; creditCents: number; balanceCents: number };

export type VatSummary = {
  from: string;
  to: string;
  regime: TaxRegime;
  /** false im regime forfettario: dort wird keine IVA abgerechnet, die Zahlen sind rein informativ. */
  applicable: boolean;
  /** IVA a debito aus Inlandsumsaetzen je Satz (nach Gutschriften). */
  debitByRate: { rateBp: number; netCents: number; vatCents: number }[];
  debitCents: number;
  /** IVA a credito aus Ausgaben und Eingangskosten italienischer (oder nicht angegebener) Lieferanten. */
  creditCents: number;
  /** Nachrichtlich: auslaendische Umsatzsteuer aus Kosten (Lieferantenland != IT), in Italien nicht abziehbar. */
  foreignVatCents: number;
  /** Positiv = Zahllast, negativ = Guthaben. */
  balanceCents: number;
  months: VatPeriod[];
  quarters: VatPeriod[];
  /** Nicht in der italienischen Liquidation enthaltene Umsaetze (netto). */
  reverseChargeNetCents: number;
  ossNetCents: number;
};

/** IVA a debito (domestic) je Satz, IVA a credito aus Ausgaben, Saldo; je Monat und je Quartal. */
export async function getVatSummary(from: Date, to: Date): Promise<VatSummary> {
  const range = toDateRange(from, to);
  const settings = await getSettings();
  const rows = await loadLedger(range, ["sale", "refund", ...COST_TYPES]);

  const byRate = new Map<number, { rateBp: number; netCents: number; vatCents: number }>();
  const months = new Map<string, VatPeriod>(monthsInRange(range).map((period) => [period, { period, debitCents: 0, creditCents: 0, balanceCents: 0 }]));
  const quarters = new Map<string, VatPeriod>();
  for (const period of months.keys()) {
    const key = quarterKey(`${period}-01`);
    if (!quarters.has(key)) quarters.set(key, { period: key, debitCents: 0, creditCents: 0, balanceCents: 0 });
  }
  let debitCents = 0;
  let creditCents = 0;
  let foreignVatCents = 0;
  let reverseChargeNetCents = 0;
  let ossNetCents = 0;

  const book = (date: string, debit: number, credit: number): void => {
    for (const bucket of [months.get(monthKey(date)), quarters.get(quarterKey(date))]) {
      if (!bucket) continue;
      bucket.debitCents += debit;
      bucket.creditCents += credit;
      bucket.balanceCents = bucket.debitCents - bucket.creditCents;
    }
  };

  for (const row of rows) {
    if (row.type === "sale" || row.type === "refund") {
      const treatment = row.taxTreatment ?? "";
      if (DOMESTIC_TREATMENTS.includes(treatment)) {
        const rateBp = row.vatRateBp ?? 0;
        const group = byRate.get(rateBp) ?? { rateBp, netCents: 0, vatCents: 0 };
        group.netCents += row.amountCents - row.vatCents;
        group.vatCents += row.vatCents;
        byRate.set(rateBp, group);
        debitCents += row.vatCents;
        book(row.date, row.vatCents, 0);
      } else if (treatment === "reverse_charge") {
        reverseChargeNetCents += row.amountCents - row.vatCents;
      } else if (OSS_TREATMENTS.includes(treatment)) {
        ossNetCents += row.amountCents - row.vatCents;
      }
      continue;
    }
    // Kosten sind negativ gebucht; die enthaltene Vorsteuer ebenfalls.
    const credit = -row.vatCents;
    if (credit === 0) continue;
    // Nur italienische IVA ist in der Liquidazione abziehbar; auslaendische Umsatzsteuer (z. B. deutsche USt
    // auf einer deutschen Quittung) wird nur nachrichtlich ausgewiesen. Ohne Landesangabe gilt der Lieferant als inlaendisch.
    if (isDeductibleInputVat(row.country)) {
      creditCents += credit;
      book(row.date, 0, credit);
    } else {
      foreignVatCents += credit;
    }
  }

  return {
    from: range.from,
    to: range.to,
    regime: settings.tax.regime,
    applicable: settings.tax.regime === "ordinario",
    debitByRate: [...byRate.values()].sort((a, b) => a.rateBp - b.rateBp),
    debitCents,
    creditCents,
    foreignVatCents,
    balanceCents: debitCents - creditCents,
    months: [...months.values()],
    quarters: [...quarters.values()],
    reverseChargeNetCents,
    ossNetCents,
  };
}

/* ------------------------------------------------------------------ */
/* Regime forfettario                                                  */
/* ------------------------------------------------------------------ */

/** Ab 100.000 EUR Einnahmen endet das regime forfettario sofort (Art. 1 Abs. 71 Gesetz 190/2014). */
export const FORFETTARIO_IMMEDIATE_EXIT_CENTS = 10_000_000;

export type ForfettarioWarningLevel = "ok" | "warning" | "limit_exceeded" | "immediate_exit";

export type ForfettarioOverview = {
  year: number;
  /** Steuer- und Beitragswerte sind Schaetzungen, keine Steuerberechnung. */
  estimate: true;
  regime: TaxRegime;
  /** Vereinnahmte Verkaeufe (ohne durchlaufende OSS-IVA). */
  collectedCents: number;
  /** Erstattungen (positiver Betrag). */
  refundedCents: number;
  /** Einnahmen nach Kassenprinzip = vereinnahmt - erstattet. */
  revenueCents: number;
  limitCents: number;
  /** Auslastung der Umsatzgrenze in Basispunkten (10000 = 100 %). */
  utilizationBp: number;
  remainingCents: number;
  immediateExitThresholdCents: number;
  /** ok < 80 %; warning >= 80 %; limit_exceeded >= 100 % (Austritt ab Folgejahr); immediate_exit >= 100.000 EUR. */
  warningLevel: ForfettarioWarningLevel;
  coefficientBp: number;
  /** Steuerpflichtiges Einkommen = Einnahmen x Rentabilitaetskoeffizient. */
  taxableIncomeCents: number;
  inpsRateBp: number;
  estimatedInpsCents: number;
  substituteTaxBp: number;
  /** Imposta sostitutiva auf das Einkommen nach Abzug der geschaetzten INPS-Beitraege. */
  estimatedSubstituteTaxCents: number;
  /** Imposta di bollo auf im Jahr ausgestellte Dokumente (vom Verkaeufer geschuldet). */
  bolloCents: number;
  bolloDocuments: number;
  months: { period: string; revenueCents: number; cumulativeCents: number }[];
};

/**
 * Uebersicht zum regime forfettario. Das Verkaufsdokument wird bei Zahlungseingang ausgestellt und die
 * Gutschrift bei Erstattung; das Buchungsdatum entspricht daher dem Geldfluss (Kassenprinzip).
 */
export async function getForfettarioOverview(year: number): Promise<ForfettarioOverview> {
  const y = parseInput(yearSchema, year);
  const range = yearRange(y);
  const settings = await getSettings();
  const rows = await loadLedger(range, ["sale", "refund"]);

  const months = new Map<string, number>(monthsInRange(range).map((period) => [period, 0]));
  let collectedCents = 0;
  let refundedCents = 0;
  for (const row of rows) {
    const net = row.amountCents - row.vatCents;
    if (row.type === "sale") collectedCents += net;
    else refundedCents += -net;
    const key = monthKey(row.date);
    months.set(key, (months.get(key) ?? 0) + net);
  }
  const revenueCents = collectedCents - refundedCents;

  const db = await getDb();
  const bolloRows = await db
    .select({ bolloCents: invoices.bolloCents })
    .from(invoices)
    .where(and(eq(invoices.year, y), gte(invoices.bolloCents, 1)));

  const tax = settings.tax;
  const limitCents = tax.forfettarioRevenueLimitCents;
  const basis = Math.max(0, revenueCents);
  const utilizationBp = limitCents > 0 ? Math.floor((basis * 10000) / limitCents) : 0;
  let warningLevel: ForfettarioWarningLevel = "ok";
  if (basis >= FORFETTARIO_IMMEDIATE_EXIT_CENTS) warningLevel = "immediate_exit";
  else if (limitCents > 0 && basis >= limitCents) warningLevel = "limit_exceeded";
  else if (limitCents > 0 && basis * 10 >= limitCents * 8) warningLevel = "warning";

  const taxableIncomeCents = percentOf(basis, tax.forfettarioCoefficientBp);
  const estimatedInpsCents = percentOf(taxableIncomeCents, tax.inpsRateBp);
  const estimatedSubstituteTaxCents = percentOf(Math.max(0, taxableIncomeCents - estimatedInpsCents), tax.forfettarioSubstituteTaxBp);

  let cumulative = 0;
  return {
    year: y,
    estimate: true,
    regime: tax.regime,
    collectedCents,
    refundedCents,
    revenueCents,
    limitCents,
    utilizationBp,
    remainingCents: Math.max(0, limitCents - basis),
    immediateExitThresholdCents: FORFETTARIO_IMMEDIATE_EXIT_CENTS,
    warningLevel,
    coefficientBp: tax.forfettarioCoefficientBp,
    taxableIncomeCents,
    inpsRateBp: tax.inpsRateBp,
    estimatedInpsCents,
    substituteTaxBp: tax.forfettarioSubstituteTaxBp,
    estimatedSubstituteTaxCents,
    bolloCents: bolloRows.reduce((s, r) => s + r.bolloCents, 0),
    bolloDocuments: bolloRows.length,
    months: [...months.entries()].map(([period, value]) => {
      cumulative += value;
      return { period, revenueCents: value, cumulativeCents: cumulative };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Gewinn- und Verlustuebersicht                                       */
/* ------------------------------------------------------------------ */

export type ProfitAndLossFigures = {
  /** Umsatz netto (ohne IVA), nach Gutschriften. */
  revenueNetCents: number;
  /** Wareneinsatz (supplier_cost). */
  costOfGoodsCents: number;
  shippingCostCents: number;
  stripeFeeCents: number;
  otherExpenseCents: number;
  /** Rohertrag = Umsatz - Wareneinsatz - Versandkosten. */
  grossProfitCents: number;
  /** Ergebnis = Rohertrag - Stripe-Gebuehren - sonstige Ausgaben. */
  resultCents: number;
};

export type ProfitAndLoss = ProfitAndLossFigures & {
  from: string;
  to: string;
  regime: TaxRegime;
  /** true: Kosten netto (italienische Vorsteuer abziehbar, regime ordinario; auslaendische USt bleibt Kosten); false: Kosten brutto (regime forfettario). */
  costsNetOfVat: boolean;
  months: (ProfitAndLossFigures & { period: string })[];
};

function emptyFigures(): ProfitAndLossFigures {
  return {
    revenueNetCents: 0,
    costOfGoodsCents: 0,
    shippingCostCents: 0,
    stripeFeeCents: 0,
    otherExpenseCents: 0,
    grossProfitCents: 0,
    resultCents: 0,
  };
}

function finishFigures(f: ProfitAndLossFigures): void {
  f.grossProfitCents = f.revenueNetCents - f.costOfGoodsCents - f.shippingCostCents;
  f.resultCents = f.grossProfitCents - f.stripeFeeCents - f.otherExpenseCents;
}

/**
 * Gewinn- und Verlustuebersicht aus dem Journal. Steuerzahlungen und Auszahlungen (tax_payment, payout)
 * sind keine betrieblichen Aufwendungen und bleiben aussen vor.
 */
export async function getProfitAndLoss(from: Date, to: Date): Promise<ProfitAndLoss> {
  const range = toDateRange(from, to);
  const settings = await getSettings();
  const costsNetOfVat = settings.tax.regime === "ordinario";
  const rows = await loadLedger(range, ["sale", "refund", ...COST_TYPES]);

  const total = emptyFigures();
  const months = new Map<string, ProfitAndLossFigures & { period: string }>(
    monthsInRange(range).map((period) => [period, { period, ...emptyFigures() }]),
  );
  for (const row of rows) {
    const month = months.get(monthKey(row.date));
    const targets = month ? [total, month] : [total];
    // Kosten als positiver Aufwand; im regime ordinario ohne die abziehbare (italienische) Vorsteuer.
    const cost = costOf(row, costsNetOfVat);
    for (const f of targets) {
      switch (row.type) {
        case "sale":
        case "refund":
          f.revenueNetCents += row.amountCents - row.vatCents;
          break;
        case "supplier_cost":
          f.costOfGoodsCents += cost;
          break;
        case "shipping_cost":
          f.shippingCostCents += cost;
          break;
        case "stripe_fee":
          f.stripeFeeCents += cost;
          break;
        case "expense":
        case "other":
          f.otherExpenseCents += cost;
          break;
        default:
          break;
      }
    }
  }
  finishFigures(total);
  for (const month of months.values()) finishFigures(month);
  return { ...total, from: range.from, to: range.to, regime: settings.tax.regime, costsNetOfVat, months: [...months.values()] };
}
