import "server-only";
import type { TaxCenterModule } from "@/server/contracts";
import { listDeadlines } from "./deadlines";
import { estimateInps, estimateTaxReserve } from "./estimates";
import { prepareF24 } from "./f24";

/**
 * Italienisches Steuerzentrum: Steuerkalender (tax_deadlines), F24-Vorbereitung (nur Entwuerfe),
 * INPS-Schaetzung (Gestione Commercianti) und Steuerruecklage fuer den Cashflow.
 *
 * Alles hier ist Arbeitshilfe und Schaetzung (estimate: true) - keine verbindliche Steuerberechnung,
 * keine Zahlung, keine Uebermittlung. Fristen und Betraege sind vom Commercialista zu bestaetigen.
 * Berechtigungen prueft die aufrufende Server Action (tax.read / tax.prepare; Freigabe nur Rolle owner).
 */

export { estimateInps, estimateTaxReserve, listDeadlines, prepareF24 };

export { CONFIRM_NOTE, DEADLINE_KINDS, PAYABLE_KINDS, buildDeadlines, type DeadlineKind, type DeadlineSpec } from "./calendar";
export {
  getTaxCenterConfig,
  setInpsParameters,
  setIrpefParameters,
  updateTaxCenterGeneral,
  type InpsYearParameters,
  type IrpefYearParameters,
  type TaxCenterConfig,
} from "./config";
export { generateDeadlines, updateDeadlineStatus } from "./deadlines";
export { computeInps, computeInpsAmounts, progressiveTax, type InpsComputation } from "./estimates";
export { paidF24ForYear } from "./paid";
export { ACCONTO_SPLIT_BP, F24_CODES, approveF24, liquidateVat, getF24Draft, listF24Drafts, markF24PaidExternally, type F24DraftView } from "./f24";

const _contract: TaxCenterModule = { listDeadlines, prepareF24, estimateInps, estimateTaxReserve };
void _contract;
