import { describe, expect, it } from "vitest";
import { DomainError } from "@/server/contracts";
import { parseCamt053 } from "./camt";
import { parseCsvStatement } from "./csv";
import { dedupeHashes } from "./index";
import { parseAmountToCents, parseDateToKey } from "./parse-shared";

describe("parseAmountToCents", () => {
  it.each([
    ["1.234,56", ",", 123456],
    ["-1.234,56", ",", -123456],
    ["1,234.56", ".", 123456],
    ["1234.56", null, 123456],
    ["123,45-", ",", -12345],
    ["(12,00)", ",", -1200],
    ["+5", null, 500],
    ["€ 3,50", null, 350],
    ["EUR 3.50", null, 350],
    ["12,5", null, 1250],
    ["1.234", ",", 123400],
    ["1.234.567,89", null, 123456789],
    ["0,01", ",", 1],
  ] as const)("%s -> %d", (raw, decimal, expected) => {
    expect(parseAmountToCents(raw, decimal)).toBe(expected);
  });

  it.each(["", "abc", "1,2,3x", "12.345,678"])("ungueltig: %s", (raw) => {
    expect(parseAmountToCents(raw, ",")).toBeNull();
  });
});

describe("parseDateToKey", () => {
  it.each([
    ["31.12.2026", "dmy", "2026-12-31"],
    ["01/02/2026", "dmy", "2026-02-01"],
    ["01/02/2026", "mdy", "2026-01-02"],
    ["2026-03-04", "dmy", "2026-03-04"],
    ["2026-03-04T10:00:00+01:00", "dmy", "2026-03-04"],
    ["5.1.26", "dmy", "2026-01-05"],
  ] as const)("%s (%s)", (raw, order, expected) => {
    expect(parseDateToKey(raw, order)).toBe(expected);
  });

  it("lehnt unmoegliche Daten ab", () => {
    expect(parseDateToKey("31.02.2026")).toBeNull();
    expect(parseDateToKey("2026-13-01")).toBeNull();
  });
});

describe("parseCsvStatement", () => {
  it("italienischer Export mit Vorzeilen, Dare/Avere und Saldo", () => {
    const csv = [
      "Conto corrente;IT60 X054 2811 1010 0000 0123 456",
      "Periodo;01/11/2026 - 30/11/2026",
      "",
      "Data contabile;Data valuta;Descrizione;Dare;Avere;Saldo",
      "03/11/2026;03/11/2026;BONIFICO STRIPE PAYMENTS EUROPE po_1ABC;;1.250,40;5.250,40",
      "05/11/2026;05/11/2026;Commissioni tenuta conto;12,50;;5.237,90",
      "Saldo finale;;;;;",
    ].join("\n");
    const result = parseCsvStatement(csv);
    expect(result.iban).toBe("IT60X0542811101000000123456");
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ bookingDate: "2026-11-03", amountCents: 125040, currency: "EUR", description: "BONIFICO STRIPE PAYMENTS EUROPE po_1ABC" });
    expect(result.rows[1]).toMatchObject({ bookingDate: "2026-11-05", amountCents: -1250 });
    expect(result.closingBalance).toEqual({ amountCents: 523790, date: "2026-11-05" });
  });

  it("deutscher Export mit Soll/Haben-Kennzeichen und Umlauten", () => {
    const csv = [
      "Buchungstag;Valutadatum;Begünstigter/Zahlungspflichtiger;Verwendungszweck;Betrag;Soll/Haben;Währung",
      "02.11.2026;02.11.2026;Stripe Technology Europe;STRIPE po_XYZ;99,00;H;EUR",
      "04.11.2026;04.11.2026;Telekom;Rechnung 11/2026;39,95;S;EUR",
    ].join("\r\n");
    const result = parseCsvStatement(csv);
    expect(result.rows.map((r) => r.amountCents)).toEqual([9900, -3995]);
    expect(result.rows[0]?.counterparty).toBe("Stripe Technology Europe");
  });

  it("englisches Format mit Komma-Trennung und Spaltenzuordnung", () => {
    const csv = ["When,What,How much,Ref", "2026-11-07,Payout,\"1,500.25\",po_77", "2026-11-08,Fee,-3.10,"].join("\n");
    const result = parseCsvStatement(csv, { bookingDate: "When", description: "What", amount: "How much", reference: "Ref", _decimal: "." });
    expect(result.rows.map((r) => [r.bookingDate, r.amountCents, r.reference])).toEqual([
      ["2026-11-07", 150025, "po_77"],
      ["2026-11-08", -310, null],
    ]);
  });

  it("meldet fehlerhafte Zeilen, ohne den Import abzubrechen", () => {
    const csv = ["Data;Importo;Descrizione", "32/11/2026;10,00;kaputt", "10/11/2026;abc;kaputt", "11/11/2026;-5,00;ok"].join("\n");
    const result = parseCsvStatement(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.errors.map((e) => e.line)).toEqual([2, 3]);
  });

  it("ohne erkennbare Kopfzeile: bank_file_invalid", () => {
    expect(() => parseCsvStatement("foo;bar\n1;2")).toThrow(DomainError);
    try {
      parseCsvStatement("foo;bar\n1;2");
    } catch (e) {
      expect((e as DomainError).code).toBe("bank_file_invalid");
    }
  });

  it("lehnt unbekannte Zuordnungsschluessel ab", () => {
    expect(() => parseCsvStatement("Data;Importo\n01/01/2026;1,00", { foo: "bar" })).toThrow(DomainError);
  });
});

const CAMT = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>MSG1</MsgId><CreDtTm>2026-11-30T18:00:00</CreDtTm></GrpHdr>
    <Stmt>
      <Id>STMT1</Id>
      <Acct><Id><IBAN>IT60X0542811101000000123456</IBAN></Id></Acct>
      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">4000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-01</Dt></Dt></Bal>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">5187.90</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-30</Dt></Dt></Bal>
      <Ntry>
        <Amt Ccy="EUR">1250.40</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-11-03</Dt></BookgDt><ValDt><Dt>2026-11-03</Dt></ValDt><AcctSvcrRef>REF-1</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <Refs><EndToEndId>po_1ABC</EndToEndId></Refs>
          <RltdPties><Dbtr><Pty><Nm>Stripe Payments Europe Ltd</Nm></Pty></Dbtr></RltdPties>
          <RmtInf><Ustrd>STRIPE PAYOUT</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">62.50</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><DtTm>2026-11-05T09:00:00</DtTm></BookgDt>
        <AddtlNtryInf>Canone mensile</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>PDNG</Cd></Sts>
        <BookgDt><Dt>2026-11-30</Dt></BookgDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

describe("parseCamt053", () => {
  it("liest gebuchte Umsaetze, IBAN und Schlusssaldo (CLBD)", () => {
    const result = parseCamt053(CAMT);
    expect(result.iban).toBe("IT60X0542811101000000123456");
    expect(result.closingBalance).toEqual({ amountCents: 518790, date: "2026-11-30" });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      bookingDate: "2026-11-03",
      amountCents: 125040,
      reference: "po_1ABC",
      counterparty: "Stripe Payments Europe Ltd",
      description: "STRIPE PAYOUT",
    });
    expect(result.rows[1]).toMatchObject({ bookingDate: "2026-11-05", amountCents: -6250, description: "Canone mensile" });
  });

  it("lehnt DTD/Entitaeten und Fremdformate ab", () => {
    expect(() => parseCamt053(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Document/>`)).toThrow(DomainError);
    expect(() => parseCamt053(`<Document><Other/></Document>`)).toThrow(DomainError);
    expect(() => parseCamt053(`<Document><BkToCstmrStmt>`)).toThrow(DomainError);
  });
});

describe("dedupeHashes", () => {
  it("gleiche Zeilen in einer Datei bleiben unterscheidbar, erneuter Import liefert dieselben Schluessel", () => {
    const row = { line: 1, bookingDate: "2026-11-05", valueDate: null, amountCents: -250, currency: "EUR", counterparty: null, description: "Gebuehr", reference: null };
    const first = dedupeHashes("IT60X0542811101000000123456", [row, { ...row, line: 2 }]);
    const again = dedupeHashes("IT60X0542811101000000123456", [row, { ...row, line: 2 }]);
    expect(first[0]).not.toBe(first[1]);
    expect(again).toEqual(first);
    expect(dedupeHashes("DE89370400440532013000", [row])[0]).not.toBe(first[0]);
  });
});
