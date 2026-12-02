import "server-only";
import { z } from "zod";
import { percentOf } from "@/lib/money";
import { getForfettarioOverview, getProfitAndLoss } from "@/server/accounting";
import { DomainError, type TaxEstimate } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { getTaxCenterConfig, type IrpefYearParameters, type TaxCenterConfig } from "./config";

/**
 * Schaetzungen (immer estimate: true) fuer INPS-Beitraege und die Einkommensteuer-Ruecklage.
 * Keine Steuerberechnung mit Rechtswirkung: Detrazioni, Addizionali, tatsaechlich gezahlte Beitraege und
 * individuelle Umstaende fehlen. Basis-Beschriftungen und Hinweise sind stabile Schluessel, die die
 * Oberflaeche uebersetzt (z. B. "basis.income" -> "Einkommen (geschaetzt)").
 */

export type InpsComputation = {
  year: number;
  regime: "forfettario" | "ordinario";
  /** Einkommen als Beitragsbasis (forfettario: Umsatz x Koeffizient; ordinario: Ergebnis laut GuV). */
  incomeCents: number;
  configured: boolean;
  fixedCents: number | null;
  percentageCents: number | null;
  totalCents: number | null;
  reduction35Applied: boolean;
  source: string | null;
  notes: string[];
};

const yearSchema = z.number().int().min(2000).max(2200);

function parseYear(year: number): number {
  const parsed = yearSchema.safeParse(year);
  if (!parsed.success) throw new DomainError("invalid_input", "Ungueltiges Jahr", { year });
  return parsed.data;
}

/** Einkommen des Jahres als Grundlage (Cent, nicht negativ). */
async function incomeBasis(year: number, regime: "forfettario" | "ordinario", coefficientBp: number): Promise<number> {
  if (regime === "forfettario") {
    const overview = await getForfettarioOverview(year);
    return percentOf(Math.max(0, overview.revenueCents), coefficientBp);
  }
  const pl = await getProfitAndLoss(new Date(`${year}-01-01T12:00:00Z`), new Date(`${year}-12-31T12:00:00Z`));
  return Math.max(0, pl.resultCents);
}

/** Reine Berechnung der INPS-Beitraege aus Einkommen und Jahresparametern (fuer Tests exportiert). */
export function computeInpsAmounts(
  incomeCents: number,
  params: { minimumIncomeCents: number; fixedContributionCents: number; rateBp: number; maxIncomeCents: number | null },
  reduction35: boolean,
): { fixedCents: number; percentageCents: number; totalCents: number } {
  const capped = params.maxIncomeCents !== null ? Math.min(incomeCents, params.maxIncomeCents) : incomeCents;
  const excess = Math.max(0, capped - params.minimumIncomeCents);
  let fixedCents = params.fixedContributionCents;
  let percentageCents = percentOf(excess, params.rateBp);
  if (reduction35) {
    fixedCents -= percentOf(fixedCents, 3500);
    percentageCents -= percentOf(percentageCents, 3500);
  }
  return { fixedCents, percentageCents, totalCents: fixedCents + percentageCents };
}

/** Progressive Einkommensteuer nach Stufen (rein, fuer Tests exportiert). */
export function progressiveTax(incomeCents: number, brackets: IrpefYearParameters["brackets"]): number {
  let remaining = Math.max(0, incomeCents);
  let lower = 0;
  let tax = 0;
  for (const bracket of brackets) {
    if (remaining <= 0) break;
    const width = bracket.upToCents === null ? remaining : Math.max(0, bracket.upToCents - lower);
    const portion = Math.min(remaining, width);
    tax += percentOf(portion, bracket.rateBp);
    remaining -= portion;
    lower = bracket.upToCents ?? lower;
  }
  return tax;
}

export async function computeInps(year: number, config?: TaxCenterConfig): Promise<InpsComputation> {
  const y = parseYear(year);
  const settings = await getSettings();
  const cfg = config ?? (await getTaxCenterConfig());
  const regime = settings.tax.regime;
  const incomeCents = await incomeBasis(y, regime, settings.tax.forfettarioCoefficientBp);
  const params = cfg.inps[String(y)];
  const notes = ["confirm_commercialista"];
  if (!params) {
    return { year: y, regime, incomeCents, configured: false, fixedCents: null, percentageCents: null, totalCents: null, reduction35Applied: false, source: null, notes: [...notes, "inps_parameters_missing"] };
  }
  const reduction35Applied = regime === "forfettario" && cfg.inpsReduction35;
  const amounts = computeInpsAmounts(incomeCents, params, reduction35Applied);
  if (params.maxIncomeCents === null) notes.push("inps_no_max_income");
  if (reduction35Applied) notes.push("inps_reduction35_applied");
  if (regime === "ordinario") notes.push("inps_income_from_profit_and_loss");
  return {
    year: y,
    regime,
    incomeCents,
    configured: true,
    fixedCents: amounts.fixedCents,
    percentageCents: amounts.percentageCents,
    totalCents: amounts.totalCents,
    reduction35Applied,
    source: params.source,
    notes,
  };
}

/** INPS Gestione Commercianti (Fixbeitraege + Beitraege auf das Einkommen ueber dem Mindesteinkommen). */
export async function estimateInps(year: number): Promise<TaxEstimate> {
  const c = await computeInps(year);
  return {
    estimate: true,
    year: c.year,
    amountCents: c.totalCents,
    basis: [
      { label: "income", amountCents: c.incomeCents },
      { label: "inps_fixed", amountCents: c.fixedCents },
      { label: "inps_percentage", amountCents: c.percentageCents },
    ],
    unknown: c.configured ? [] : ["inps.parameters"],
    notes: c.source ? [...c.notes, `source: ${c.source}`] : c.notes,
  };
}

/**
 * Steuerruecklage fuer die Einkommensteuer des Jahres (ohne INPS, die der Cashflow getrennt ausweist).
 * forfettario: (Umsatz x Koeffizient - INPS) x Satz der imposta sostitutiva.
 * ordinario: IRPEF nach den hinterlegten Stufen auf (Ergebnis - INPS); ohne Stufen unbekannt.
 */
export async function estimateTaxReserve(year: number): Promise<TaxEstimate> {
  const y = parseYear(year);
  const settings = await getSettings();
  const config = await getTaxCenterConfig();
  const inps = await computeInps(y, config);
  const unknown: string[] = [];
  const notes = ["confirm_commercialista"];
  const inpsDeduction = inps.totalCents;
  if (inpsDeduction === null) {
    unknown.push("inps.parameters");
    notes.push("inps_not_deducted");
  }
  const taxable = Math.max(0, inps.incomeCents - (inpsDeduction ?? 0));
  if (settings.tax.regime === "forfettario") {
    const rateBp = settings.tax.forfettarioSubstituteTaxBp;
    notes.push("forfettario_substitute_tax");
    return {
      estimate: true,
      year: y,
      amountCents: percentOf(taxable, rateBp),
      basis: [
        { label: "income", amountCents: inps.incomeCents },
        { label: "inps_deduction", amountCents: inpsDeduction },
        { label: "taxable_income", amountCents: taxable },
      ],
      unknown,
      notes,
    };
  }
  const irpef = config.irpef[String(y)];
  notes.push("irpef_without_deductions_and_surcharges");
  if (!irpef) {
    return {
      estimate: true,
      year: y,
      amountCents: null,
      basis: [
        { label: "income", amountCents: inps.incomeCents },
        { label: "inps_deduction", amountCents: inpsDeduction },
        { label: "taxable_income", amountCents: taxable },
      ],
      unknown: [...unknown, "irpef.brackets"],
      notes,
    };
  }
  return {
    estimate: true,
    year: y,
    amountCents: progressiveTax(taxable, irpef.brackets),
    basis: [
      { label: "income", amountCents: inps.incomeCents },
      { label: "inps_deduction", amountCents: inpsDeduction },
      { label: "taxable_income", amountCents: taxable },
    ],
    unknown,
    notes: [...notes, `source: ${irpef.source}`],
  };
}
