import { parse } from "csv-parse/sync";

/**
 * Liest den Journal-Export des Buchhaltungsmoduls (exportLedgerCsv) wieder ein.
 * Hintergrund: Das Modul stellt das Journal bisher nur als CSV bereit; die Journalseite zeigt genau diese Daten an,
 * statt an den Modulen vorbei auf die Tabelle zuzugreifen.
 * Format: Semikolon, Dezimalkomma, UTF-8 mit BOM, CRLF, Kopfzeile.
 */

export type LedgerRow = {
  /** Buchungsdatum "YYYY-MM-DD". */
  date: string;
  type: string;
  description: string;
  /** Vorzeichenbehaftet: Einnahmen positiv, Kosten und Erstattungen negativ. */
  amountCents: number;
  vatCents: number;
  vatRateBp: number | null;
  country: string | null;
  taxTreatment: string | null;
  orderId: string | null;
  invoiceId: string | null;
  purchaseOrderId: string | null;
  expenseId: string | null;
  paymentId: string | null;
  refundId: string | null;
  /** Eindeutiger Schluessel der Buchung. */
  key: string;
};

const COLUMN_COUNT = 15;

/** "-1234,56" -> -123456 (rein ganzzahlig). Wirft bei unerwartetem Format. */
export function decimalToCents(value: string): number {
  const match = /^(-?)(\d+),(\d{2})$/.exec(value.trim());
  if (!match) throw new Error(`Unerwarteter Betrag im Journal-Export: "${value}"`);
  const cents = Number(match[2]) * 100 + Number(match[3]);
  return match[1] === "-" && cents !== 0 ? -cents : cents;
}

/** Der Export stellt Freitext, der wie eine Formel beginnt, ein Hochkomma voran - fuer die Anzeige wieder entfernen. */
function unguard(value: string): string {
  return /^'[=+\-@]/.test(value) ? value.slice(1) : value;
}

const orNull = (value: string): string | null => (value === "" ? null : value);

export function parseLedgerCsv(csv: string): LedgerRow[] {
  const records = parse(csv, { delimiter: ";", bom: true, skip_empty_lines: true, relax_column_count: false }) as string[][];
  const [header, ...rows] = records;
  if (!header) return [];
  if (header.length !== COLUMN_COUNT) {
    throw new Error(`Journal-Export hat ${header.length} statt ${COLUMN_COUNT} Spalten - das Format hat sich geaendert.`);
  }
  return rows.map((r) => {
    const cell = (index: number): string => r[index] ?? "";
    return {
      date: cell(0),
      type: cell(1),
      description: unguard(cell(2)),
      amountCents: decimalToCents(cell(3)),
      vatCents: decimalToCents(cell(4)),
      vatRateBp: cell(5) === "" ? null : decimalToCents(cell(5)),
      country: orNull(unguard(cell(6))),
      taxTreatment: orNull(unguard(cell(7))),
      orderId: orNull(cell(8)),
      invoiceId: orNull(cell(9)),
      purchaseOrderId: orNull(cell(10)),
      expenseId: orNull(cell(11)),
      paymentId: orNull(cell(12)),
      refundId: orNull(cell(13)),
      key: unguard(cell(14)),
    };
  });
}

export type LedgerTypeTotal = { type: string; count: number; amountCents: number; vatCents: number };

export type LedgerTotals = {
  count: number;
  /** Summe aller Buchungen (Einnahmen minus Ausgaben). */
  amountCents: number;
  vatCents: number;
  incomeCents: number;
  /** Summe der negativen Buchungen als positiver Betrag. */
  outgoingCents: number;
  byType: LedgerTypeTotal[];
};

/** Summen des Zeitraums, gesamt und je Buchungsart (in der uebergebenen Reihenfolge der Arten). */
export function summarizeLedger(rows: LedgerRow[], typeOrder: readonly string[]): LedgerTotals {
  const byType = new Map<string, LedgerTypeTotal>();
  let amountCents = 0;
  let vatCents = 0;
  let incomeCents = 0;
  let outgoingCents = 0;
  for (const row of rows) {
    const group = byType.get(row.type) ?? { type: row.type, count: 0, amountCents: 0, vatCents: 0 };
    group.count += 1;
    group.amountCents += row.amountCents;
    group.vatCents += row.vatCents;
    byType.set(row.type, group);
    amountCents += row.amountCents;
    vatCents += row.vatCents;
    if (row.amountCents >= 0) incomeCents += row.amountCents;
    else outgoingCents += -row.amountCents;
  }
  const rank = (type: string): number => {
    const index = typeOrder.indexOf(type);
    return index === -1 ? typeOrder.length : index;
  };
  return {
    count: rows.length,
    amountCents,
    vatCents,
    incomeCents,
    outgoingCents,
    byType: [...byType.values()].sort((a, b) => rank(a.type) - rank(b.type) || a.type.localeCompare(b.type)),
  };
}
