import { taxNoteKind, vatLines, type TaxNoteKind } from "@/components/shop/checkout/totals";
import type { OrderView } from "@/server/contracts";

/** Eine MwSt.-Zeile der Summenliste im Konto; rateBp null = Satz unbekannt (nur Gesamtsteuer vorhanden). */
export type AccountVatLine = { rateBp: number | null; vatCents: number };

type TaxFields = Pick<OrderView, "taxTreatment" | "taxBreakdown" | "taxCents">;

/**
 * MwSt.-Zeilen fuer die Bestelldetails im Kundenkonto.
 * Ohne Steuerausweis (regime forfettario) und bei Reverse Charge gibt es keine MwSt.-Zeile - das Steuermodul
 * liefert dort eine Breakdown-Zeile mit 0 %, die nicht als "MwSt. 0 %" erscheinen darf; stattdessen zeigt
 * die Seite den Steuerhinweis (TaxNotes). Bei ausgewiesener Steuer: nur Saetze mit tatsaechlicher Steuer,
 * ersatzweise die Gesamtsteuer ohne Satz.
 */
export function accountVatLines(order: TaxFields): AccountVatLine[] {
  if (taxNoteKind(order.taxTreatment) !== "vat") return [];
  const lines = vatLines(order.taxBreakdown);
  if (lines.length > 0) return lines.map((line) => ({ rateBp: line.rateBp, vatCents: line.vatCents }));
  if (order.taxCents > 0) return [{ rateBp: null, vatCents: order.taxCents }];
  return [];
}

/** Schluessel (Namensraum account) fuer die Gesamtbetrag-Zeile: bei Reverse Charge ist der Betrag netto. */
export function accountTotalLabelKey(kind: TaxNoteKind): "orders.totals.total" | "orders.totals.totalNet" {
  return kind === "reverse_charge" ? "orders.totals.totalNet" : "orders.totals.total";
}
