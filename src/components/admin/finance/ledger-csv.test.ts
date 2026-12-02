import { stringify } from "csv-stringify/sync";
import { describe, expect, it } from "vitest";
import { decimalToCents, parseLedgerCsv, summarizeLedger } from "./ledger-csv";

const HEADER = [
  "Data",
  "Tipo",
  "Descrizione",
  "Importo",
  "di cui IVA",
  "Aliquota IVA %",
  "Paese",
  "Trattamento IVA",
  "Ordine",
  "Documento",
  "Ordine fornitore",
  "Spesa",
  "Pagamento",
  "Rimborso",
  "Chiave",
];

/** Gleiche Optionen wie der Export des Buchhaltungsmoduls. */
const toCsv = (rows: string[][]): string => stringify([HEADER, ...rows], { delimiter: ";", bom: true, record_delimiter: "\r\n" });

describe("decimalToCents", () => {
  it("rechnet ganzzahlig", () => {
    expect(decimalToCents("0,00")).toBe(0);
    expect(decimalToCents("12,50")).toBe(1250);
    expect(decimalToCents("-1234,56")).toBe(-123456);
    expect(decimalToCents("-0,00")).toBe(0);
    expect(decimalToCents("1005,10")).toBe(100510);
  });

  it("weist andere Formate ab", () => {
    for (const value of ["", "12.50", "12,5", "1.234,56", "abc", "12"]) {
      expect(() => decimalToCents(value), value).toThrow();
    }
  });
});

describe("parseLedgerCsv", () => {
  it("liest Zeilen mit Semikolon, Zeilenumbruch und Anfuehrungszeichen im Text", () => {
    const order = "11111111-1111-4111-8111-111111111111";
    const invoice = "22222222-2222-4222-8222-222222222222";
    const csv = toCsv([
      ["2026-03-01", "sale", 'Bestellung "A"; Teil 1', "122,00", "22,00", "22,00", "IT", "domestic", order, invoice, "", "", "", "", "sale:1"],
      ["2026-03-02", "stripe_fee", "Gebühr", "-1,95", "0,00", "", "", "", order, "", "", "", "", "", "fee:1"],
      ["2026-03-03", "expense", "'=SUMME(A1)", "-50,00", "-9,02", "", "DE", "", "", "", "", "33333333-3333-4333-8333-333333333333", "", "", "expense:3"],
    ]);
    const rows = parseLedgerCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      date: "2026-03-01",
      type: "sale",
      description: 'Bestellung "A"; Teil 1',
      amountCents: 12200,
      vatCents: 2200,
      vatRateBp: 2200,
      country: "IT",
      taxTreatment: "domestic",
      orderId: order,
      invoiceId: invoice,
      expenseId: null,
      key: "sale:1",
    });
    expect(rows[1]).toMatchObject({ amountCents: -195, vatCents: 0, vatRateBp: null, country: null, taxTreatment: null });
    // Das Hochkomma des Formelschutzes wird fuer die Anzeige entfernt.
    expect(rows[2]?.description).toBe("=SUMME(A1)");
    expect(rows[2]?.vatCents).toBe(-902);
  });

  it("liefert bei reinem Kopf eine leere Liste", () => {
    expect(parseLedgerCsv(toCsv([]))).toEqual([]);
    expect(parseLedgerCsv("")).toEqual([]);
  });

  it("meldet ein geaendertes Spaltenformat", () => {
    expect(() => parseLedgerCsv("﻿Data;Tipo\r\n2026-01-01;sale\r\n")).toThrow(/Spalten/);
  });
});

describe("summarizeLedger", () => {
  it("summiert gesamt und je Buchungsart in fester Reihenfolge", () => {
    const rows = parseLedgerCsv(
      toCsv([
        ["2026-03-01", "sale", "a", "100,00", "0,00", "", "", "", "", "", "", "", "", "", "k1"],
        ["2026-03-02", "expense", "b", "-30,00", "-5,41", "", "", "", "", "", "", "", "", "", "k2"],
        ["2026-03-03", "sale", "c", "50,00", "9,02", "22,00", "IT", "domestic", "", "", "", "", "", "", "k3"],
        ["2026-03-04", "refund", "d", "-20,00", "0,00", "", "", "", "", "", "", "", "", "", "k4"],
      ]),
    );
    const totals = summarizeLedger(rows, ["sale", "refund", "expense"]);
    expect(totals).toMatchObject({ count: 4, amountCents: 10000, vatCents: 361, incomeCents: 15000, outgoingCents: 5000 });
    expect(totals.byType).toEqual([
      { type: "sale", count: 2, amountCents: 15000, vatCents: 902 },
      { type: "refund", count: 1, amountCents: -2000, vatCents: 0 },
      { type: "expense", count: 1, amountCents: -3000, vatCents: -541 },
    ]);
  });
});
