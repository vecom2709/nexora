import { eq } from "drizzle-orm";
import { XMLParser } from "fast-xml-parser";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { invoiceCounters, invoices, ledgerEntries } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { getSettings, updateSettings } from "@/server/settings";
import {
  exportFatturapaZipEntries,
  getInvoice,
  issueCreditNoteForRefund,
  issueDocumentForOrder,
  listInvoices,
  markInvoiceExported,
  recordLedgerEntry,
  regenerateFatturapaXml,
  renderInvoicePdf,
  setSdiResult,
} from "./index";
import { allocateRefund } from "./documents";
import { toLatin1 } from "./fatturapa";
import { allocateProportional, unitPriceDecimal } from "./shared";
import { completeCompanyProfile, ledgerForOrder, loadInvoice, seedOrder, seedRefund } from "./test-helpers";

type XmlObject = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (name) => ["DettaglioLinee", "DatiRiepilogo", "Causale"].includes(name),
});

function parseXml(xml: string): { header: XmlObject; body: XmlObject; root: XmlObject } {
  const parsed = parser.parse(xml) as Record<string, XmlObject>;
  const root = parsed["p:FatturaElettronica"];
  if (!root) throw new Error("Wurzelelement fehlt");
  return { root, header: root.FatturaElettronicaHeader as XmlObject, body: root.FatturaElettronicaBody as XmlObject };
}

const at = (object: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((value, key) => (value && typeof value === "object" ? (value as XmlObject)[key] : undefined), object);

const cents = (value: unknown): number => Math.round(Number(value) * 100);

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

describe("accounting: Hilfsfunktionen", () => {
  it("verteilt proportional und centgenau", () => {
    expect(allocateProportional(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateProportional(3333, [12200, 1100]).reduce((a, b) => a + b, 0)).toBe(3333);
    expect(allocateProportional(50, [0, 0])).toEqual([50, 0]);
  });

  it("berechnet Stueckpreise ohne Fliesskomma", () => {
    expect(unitPriceDecimal(1000, 3)).toBe("3.33333333");
    expect(unitPriceDecimal(-1000, 3)).toBe("-3.33333333");
    expect(unitPriceDecimal(5, 1)).toBe("0.05000000");
  });

  it("bereinigt Text auf Latin-1", () => {
    expect(toLatin1("Łódź – „Größe“ 10 € \u{1F600}")).toBe('Lódz - "Größe" 10 EUR ?');
    expect(toLatin1("Ελλάδα")).toBe("??????");
  });

  it("teilt Erstattungen nach Satz und uebernimmt den Rest exakt", () => {
    const origin = [
      { rateBp: 1000, netCents: 1000, vatCents: 100, grossCents: 1100 },
      { rateBp: 2200, netCents: 10000, vatCents: 2200, grossCents: 12200 },
    ];
    const first = allocateRefund(3333, origin, origin);
    expect(first.reduce((s, p) => s + p.grossCents, 0)).toBe(3333);
    for (const part of first) expect(part.netCents + part.vatCents).toBe(part.grossCents);
    const remaining = origin.map((o) => {
      const p = first.find((x) => x.rateBp === o.rateBp);
      return { rateBp: o.rateBp, netCents: o.netCents - (p?.netCents ?? 0), vatCents: o.vatCents - (p?.vatCents ?? 0), grossCents: o.grossCents - (p?.grossCents ?? 0) };
    });
    const rest = allocateRefund(13300 - 3333, origin, remaining);
    expect(rest).toEqual(remaining);
  });
});

describe("accounting: Dokumente", () => {
  beforeAll(async () => {
    await createTestDb();
    await completeCompanyProfile("forfettario");
  });
  afterAll(async () => {
    await closeDb();
  });

  it("vergibt Nummern luecklos unter Parallelitaet und bleibt idempotent", async () => {
    const seeded = [];
    for (let i = 0; i < 12; i++) {
      seeded.push(await seedOrder({ treatment: "forfettario_no_vat", regime: "forfettario", items: [{ qty: 1, net: 1000 + i, vat: 0, rate: 0 }] }));
    }
    // Jede Bestellung dreifach parallel: es darf je Bestellung genau ein Dokument entstehen.
    const calls = seeded.flatMap((o) => [issueDocumentForOrder(o.orderId), issueDocumentForOrder(o.orderId), issueDocumentForOrder(o.orderId)]);
    const results = await Promise.all(calls);
    expect(new Set(results.map((r) => r.invoiceId)).size).toBe(12);

    const db = await getDb();
    const docs = await db.select().from(invoices).where(eq(invoices.series, "RC"));
    expect(docs).toHaveLength(12);
    const year = docs[0]?.year ?? 0;
    expect(docs.map((d) => d.number).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    for (const doc of docs) {
      expect(doc.fullNumber).toBe(`RC ${year}/${String(doc.number).padStart(6, "0")}`);
      expect(doc.type).toBe("receipt");
      expect(doc.sdiStatus).toBe("not_required");
      expect(doc.fatturapaXml).toBeNull();
    }
    const [counter] = await db.select().from(invoiceCounters).where(eq(invoiceCounters.series, "RC"));
    expect(counter?.lastNumber).toBe(12);

    const first = seeded[0];
    if (!first) throw new Error("seed");
    const again = await issueDocumentForOrder(first.orderId);
    expect(results.map((r) => r.invoiceId)).toContain(again.invoiceId);
    const ledger = await ledgerForOrder(first.orderId);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.dedupeKey).toBe(`sale:${first.orderId}:0`);
    expect(ledger[0]?.amountCents).toBe(first.totalCents);
  });

  it("lehnt unbezahlte und unbekannte Bestellungen ab", async () => {
    const unpaid = await seedOrder({ treatment: "forfettario_no_vat", regime: "forfettario", paid: false, items: [{ qty: 1, net: 500, vat: 0, rate: 0 }] });
    await expectDomainError(issueDocumentForOrder(unpaid.orderId), "order_not_paid");
    await expectDomainError(issueDocumentForOrder("00000000-0000-4000-8000-000000000000"), "order_not_found");
    await expectDomainError(issueDocumentForOrder("keine-uuid"), "invalid_input");
    const db = await getDb();
    // Fehlgeschlagene Versuche verbrauchen keine Nummer.
    const [counter] = await db.select().from(invoiceCounters).where(eq(invoiceCounters.series, "RC"));
    expect(counter?.lastNumber).toBe(12);
  });

  it("forfettario: Natura N2.2, Pflichtwortlaut und Bollo-Grenze bei 77,47 EUR", async () => {
    const below = await seedOrder({
      treatment: "forfettario_no_vat",
      regime: "forfettario",
      invoiceRequested: true,
      codiceFiscale: "BNCGLI85M41H501X",
      items: [{ qty: 1, net: 7747, vat: 0, rate: 0 }],
    });
    const above = await seedOrder({
      treatment: "forfettario_no_vat",
      regime: "forfettario",
      invoiceRequested: true,
      codiceFiscale: "BNCGLI85M41H501X",
      locale: "de",
      items: [{ qty: 2, net: 7000, vat: 0, rate: 0 }],
      shipping: { net: 748, vat: 0, rate: 0 },
    });
    const docBelow = await loadInvoice((await issueDocumentForOrder(below.orderId)).invoiceId);
    const docAbove = await loadInvoice((await issueDocumentForOrder(above.orderId)).invoiceId);

    expect(docBelow.type).toBe("invoice");
    expect(docBelow.bolloCents).toBe(0);
    expect(docBelow.fullNumber).toMatch(/^FT \d{4}\/000001$/);
    expect(docBelow.legalNotes.join(" ")).toContain("art. 1, commi da 54 a 89, della Legge n. 190/2014 - Regime forfettario");
    expect(docBelow.legalNotes.join(" ")).not.toContain("Imposta di bollo");
    expect(docBelow.legalNotes).toHaveLength(1);

    expect(docAbove.totalCents).toBe(7748);
    expect(docAbove.bolloCents).toBe(200);
    expect(docAbove.netCents).toBe(7748);
    expect(docAbove.taxCents).toBe(0);
    expect(docAbove.lines).toHaveLength(2);
    expect(docAbove.lines.every((l) => l.natura === "N2.2" && l.rateBp === 0)).toBe(true);
    expect(docAbove.lines[1]?.description).toContain("Versand");
    // Italienischer Wortlaut plus Uebersetzung in der Dokumentsprache.
    expect(docAbove.legalNotes).toHaveLength(4);
    expect(docAbove.legalNotes[0]).toContain("Operazione non soggetta a ritenuta alla fonte a titolo di acconto ai sensi dell'art. 1, comma 67");
    expect(docAbove.legalNotes[1]).toContain("Pauschalregelung");
    expect(docAbove.legalNotes[2]).toBe("Imposta di bollo assolta in modo virtuale ai sensi del D.M. 17.06.2014");
    expect(docAbove.sdiStatus).toBe("pending");

    const { header, body } = parseXml(docAbove.fatturapaXml ?? "");
    expect(at(header, "CedentePrestatore.DatiAnagrafici.RegimeFiscale")).toBe("RF19");
    expect(at(body, "DatiGenerali.DatiGeneraliDocumento.DatiBollo.BolloVirtuale")).toBe("SI");
    expect(at(body, "DatiGenerali.DatiGeneraliDocumento.DatiBollo.ImportoBollo")).toBe("2.00");
    expect(at(body, "DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento")).toBe("77.48");
    const riepilogo = at(body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    expect(riepilogo).toHaveLength(1);
    expect(riepilogo[0]?.Natura).toBe("N2.2");
    expect(riepilogo[0]?.AliquotaIVA).toBe("0.00");
    expect(riepilogo[0]?.ImponibileImporto).toBe("77.48");
    expect(riepilogo[0]?.Imposta).toBe("0.00");
    const causali = at(body, "DatiGenerali.DatiGeneraliDocumento.Causale") as string[];
    expect(causali.every((c) => c.length <= 200)).toBe(true);
    expect(causali.join(" ")).toContain("Regime forfettario");
    expect(parseXml(docBelow.fatturapaXml ?? "").body).not.toHaveProperty("DatiGenerali.DatiGeneraliDocumento.DatiBollo");

    // Zahlungsbeleg: nie Bollo, kein XML.
    const receipt = await seedOrder({ treatment: "forfettario_no_vat", regime: "forfettario", items: [{ qty: 1, net: 20000, vat: 0, rate: 0 }] });
    const docReceipt = await loadInvoice((await issueDocumentForOrder(receipt.orderId)).invoiceId);
    expect(docReceipt.type).toBe("receipt");
    expect(docReceipt.bolloCents).toBe(0);
    expect(docReceipt.legalNotes.join(" ")).toContain("art. 22 DPR 633/72");
  });

  it("erzeugt vollstaendiges FatturaPA-XML fuer Inlandsrechnungen (regime ordinario)", async () => {
    await updateSettings({ tax: { regime: "ordinario" } });
    const order = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      customerType: "b2b",
      vatNumber: "IT09876543210",
      sdiCode: "abc1234",
      billing: { name: "Luca Verdi", company: "Verdi S.r.l." },
      items: [
        { name: "Caffè «Gran Riserva» – 1 kg", sku: "CAF-001", qty: 3, net: 3000, vat: 660, rate: 2200 },
        { name: "Libro", qty: 1, net: 1000, vat: 40, rate: 400 },
      ],
      shipping: { net: 500, vat: 110, rate: 2200 },
    });
    const doc = await loadInvoice((await issueDocumentForOrder(order.orderId)).invoiceId);
    expect(doc.type).toBe("invoice");
    expect(doc.totalCents).toBe(order.totalCents);
    expect(doc.bolloCents).toBe(0);
    expect(doc.legalNotes).toEqual([]);
    expect(doc.taxBreakdown).toEqual([
      { rateBp: 400, netCents: 1000, vatCents: 40, grossCents: 1040 },
      { rateBp: 2200, netCents: 3500, vatCents: 770, grossCents: 4270 },
    ]);
    expect(doc.fatturapaFilename).toMatch(/^IT01234567890_[0-9A-Z]{5}\.xml$/);

    const xml = doc.fatturapaXml ?? "";
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    const { root, header, body } = parseXml(xml);
    expect(root["@_versione"]).toBe("FPR12");
    expect(root["@_xmlns:p"]).toBe("http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2");
    expect(at(header, "DatiTrasmissione.IdTrasmittente.IdPaese")).toBe("IT");
    expect(at(header, "DatiTrasmissione.IdTrasmittente.IdCodice")).toBe("RSSMRA80A01H501U");
    expect(at(header, "DatiTrasmissione.FormatoTrasmissione")).toBe("FPR12");
    expect(at(header, "DatiTrasmissione.CodiceDestinatario")).toBe("ABC1234");
    expect(`IT01234567890_${String(at(header, "DatiTrasmissione.ProgressivoInvio"))}.xml`).toBe(doc.fatturapaFilename);
    expect(at(header, "CedentePrestatore.DatiAnagrafici.IdFiscaleIVA.IdCodice")).toBe("01234567890");
    expect(at(header, "CedentePrestatore.DatiAnagrafici.RegimeFiscale")).toBe("RF01");
    expect(at(header, "CedentePrestatore.Sede.CAP")).toBe("20121");
    expect(at(header, "CedentePrestatore.Sede.Provincia")).toBe("MI");
    expect(at(header, "CedentePrestatore.IscrizioneREA.NumeroREA")).toBe("1234567");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.IdFiscaleIVA.IdPaese")).toBe("IT");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.IdFiscaleIVA.IdCodice")).toBe("09876543210");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.Anagrafica.Denominazione")).toBe("Verdi S.r.l.");
    expect(at(header, "CessionarioCommittente.Sede.CAP")).toBe("00184");
    expect(at(header, "CessionarioCommittente.Sede.Provincia")).toBe("RM");

    const general = at(body, "DatiGenerali.DatiGeneraliDocumento") as XmlObject;
    expect(general.TipoDocumento).toBe("TD01");
    expect(general.Divisa).toBe("EUR");
    expect(general.Numero).toBe(doc.fullNumber);
    expect(general.Data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cents(general.ImportoTotaleDocumento)).toBe(doc.totalCents);
    expect((general.Causale as string[])[0]).toBe(`Ordine n. ${order.number}`);

    const lines = at(body, "DatiBeniServizi.DettaglioLinee") as XmlObject[];
    expect(lines).toHaveLength(3);
    expect(lines.map((l) => l.NumeroLinea)).toEqual(["1", "2", "3"]);
    expect(lines[0]?.Descrizione).toBe("Caffè «Gran Riserva» - 1 kg");
    expect(lines[0]?.Quantita).toBe("3.00");
    expect(lines[0]?.PrezzoUnitario).toBe("10.00");
    expect(lines[0]?.PrezzoTotale).toBe("30.00");
    expect(lines[0]?.AliquotaIVA).toBe("22.00");
    expect(at(lines[0], "CodiceArticolo.CodiceValore")).toBe("CAF-001");
    expect(lines.reduce((s, l) => s + cents(l.PrezzoTotale), 0)).toBe(doc.netCents);

    const riepilogo = at(body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    expect(riepilogo).toHaveLength(2);
    expect(riepilogo.map((r) => [r.AliquotaIVA, r.ImponibileImporto, r.Imposta, r.EsigibilitaIVA])).toEqual([
      ["22.00", "35.00", "7.70", "I"],
      ["4.00", "10.00", "0.40", "I"],
    ]);
    expect(riepilogo.reduce((s, r) => s + cents(r.ImponibileImporto) + cents(r.Imposta), 0)).toBe(doc.totalCents);
    expect(at(body, "DatiPagamento.CondizioniPagamento")).toBe("TP02");
    expect(at(body, "DatiPagamento.DettaglioPagamento.ModalitaPagamento")).toBe("MP08");
    expect(cents(at(body, "DatiPagamento.DettaglioPagamento.ImportoPagamento"))).toBe(doc.totalCents);

    // Journal: eine Buchung je Steuersatz.
    const ledger = (await ledgerForOrder(order.orderId)).sort((a, b) => (a.vatRateBp ?? 0) - (b.vatRateBp ?? 0));
    expect(ledger.map((l) => [l.type, l.vatRateBp, l.amountCents, l.vatCents, l.country, l.taxTreatment, l.dedupeKey])).toEqual([
      ["sale", 400, 1040, 40, "IT", "domestic", `sale:${order.orderId}:400`],
      ["sale", 2200, 4270, 770, "IT", "domestic", `sale:${order.orderId}:2200`],
    ]);

    // Italienischer Privatkunde mit PEC statt Codice Destinatario.
    const pecOrder = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      invoiceRequested: true,
      codiceFiscale: "bncgli85m41h501x",
      pec: "giulia@pec.example.it",
      items: [{ qty: 1, net: 1000, vat: 220, rate: 2200 }],
    });
    const pecDoc = await loadInvoice((await issueDocumentForOrder(pecOrder.orderId)).invoiceId);
    const pecXml = parseXml(pecDoc.fatturapaXml ?? "");
    expect(at(pecXml.header, "DatiTrasmissione.CodiceDestinatario")).toBe("0000000");
    expect(at(pecXml.header, "DatiTrasmissione.PECDestinatario")).toBe("giulia@pec.example.it");
    expect(at(pecXml.header, "CessionarioCommittente.DatiAnagrafici.CodiceFiscale")).toBe("BNCGLI85M41H501X");
    expect(at(pecXml.header, "CessionarioCommittente.DatiAnagrafici.IdFiscaleIVA")).toBeUndefined();
    // Progressivo ist fortlaufend und in den Einstellungen gespeichert.
    const progressives = [doc.fatturapaFilename, pecDoc.fatturapaFilename].map((f) => parseInt((f ?? "").slice(14, 19), 36));
    expect((progressives[1] ?? 0) - (progressives[0] ?? 0)).toBe(1);
    expect((await getSettings()).tax.fatturapaProgressive).toBe(progressives[1]);
  });

  it("reverse charge: Natura N3.2, Auslandskunde mit XXXXXXX / CAP 00000 / Provincia EE", async () => {
    const order = await seedOrder({
      treatment: "reverse_charge",
      regime: "ordinario",
      taxCountry: "DE",
      customerType: "b2b",
      vatNumber: "DE123456789",
      locale: "en",
      billing: { name: "Jörg Müller", company: "Müller GmbH", line1: "Hauptstraße 5", postalCode: "10115", city: "Berlin", province: null, country: "DE" },
      items: [{ qty: 4, net: 40000, vat: 0, rate: 0 }],
    });
    const doc = await loadInvoice((await issueDocumentForOrder(order.orderId)).invoiceId);
    expect(doc.bolloCents).toBe(0);
    expect(doc.taxCents).toBe(0);
    expect(doc.lines[0]?.natura).toBe("N3.2");
    expect(doc.legalNotes[0]).toBe("Operazione non imponibile ai sensi dell'art. 41 D.L. 331/1993 - Inversione contabile (reverse charge)");
    expect(doc.legalNotes[1]).toContain("reverse charge");
    const { header, body } = parseXml(doc.fatturapaXml ?? "");
    expect(at(header, "DatiTrasmissione.CodiceDestinatario")).toBe("XXXXXXX");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.IdFiscaleIVA.IdPaese")).toBe("DE");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.IdFiscaleIVA.IdCodice")).toBe("123456789");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.Anagrafica.Denominazione")).toBe("Müller GmbH");
    expect(at(header, "CessionarioCommittente.Sede.CAP")).toBe("00000");
    expect(at(header, "CessionarioCommittente.Sede.Provincia")).toBe("EE");
    expect(at(header, "CessionarioCommittente.Sede.Nazione")).toBe("DE");
    const riepilogo = at(body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    expect(riepilogo.map((r) => [r.AliquotaIVA, r.Natura, r.ImponibileImporto, r.Imposta])).toEqual([["0.00", "N3.2", "400.00", "0.00"]]);
    expect(String(riepilogo[0]?.RiferimentoNormativo)).toContain("art. 41 D.L. 331/1993");
  });

  it("OSS: IVA des Bestimmungslands, im XML Natura N7 mit Betragsangabe", async () => {
    const order = await seedOrder({
      treatment: "oss",
      regime: "ordinario",
      taxCountry: "DE",
      invoiceRequested: true,
      locale: "de",
      billing: { name: "Anna Schmidt", line1: "Ringstraße 9", postalCode: "80331", city: "München", province: null, country: "DE" },
      items: [
        { qty: 2, net: 2000, vat: 380, rate: 1900 },
        { qty: 1, net: 1000, vat: 70, rate: 700 },
      ],
      shipping: { net: 500, vat: 95, rate: 1900 },
    });
    const doc = await loadInvoice((await issueDocumentForOrder(order.orderId)).invoiceId);
    expect(doc.totalCents).toBe(4045);
    expect(doc.taxCents).toBe(545);
    expect(doc.taxCountry).toBe("DE");
    expect(doc.lines.every((l) => l.natura === "N7")).toBe(true);
    expect(doc.lines.map((l) => l.rateBp)).toEqual([1900, 700, 1900]);
    expect(doc.legalNotes[0]).toContain("art. 74-sexies del DPR 633/72");
    expect(doc.legalNotes[0]).toContain("Germania");
    expect(doc.legalNotes[1]).toContain("Deutschland");

    const { header, body } = parseXml(doc.fatturapaXml ?? "");
    expect(at(header, "DatiTrasmissione.CodiceDestinatario")).toBe("XXXXXXX");
    expect(at(header, "CessionarioCommittente.DatiAnagrafici.IdFiscaleIVA.IdCodice")).toBe("0000000");
    const lines = at(body, "DatiBeniServizi.DettaglioLinee") as XmlObject[];
    // 3 Dokumentzeilen + je Steuersatz eine Zeile mit der auslaendischen IVA.
    expect(lines).toHaveLength(5);
    expect(lines.every((l) => l.AliquotaIVA === "0.00" && l.Natura === "N7")).toBe(true);
    expect(at(lines[0], "AltriDatiGestionali.TipoDato")).toBe("IVA-OSS");
    expect(at(lines[0], "AltriDatiGestionali.RiferimentoNumero")).toBe("3.80");
    expect(lines.slice(3).map((l) => l.PrezzoTotale)).toEqual(["0.70", "4.75"]);
    const riepilogo = at(body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    expect(riepilogo.map((r) => [r.AliquotaIVA, r.Natura, r.ImponibileImporto, r.Imposta])).toEqual([["0.00", "N7", "40.45", "0.00"]]);
    expect(lines.reduce((s, l) => s + cents(l.PrezzoTotale), 0)).toBe(doc.totalCents);
    expect(cents(at(body, "DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento"))).toBe(doc.totalCents);

    const ledger = (await ledgerForOrder(order.orderId)).sort((a, b) => (a.vatRateBp ?? 0) - (b.vatRateBp ?? 0));
    expect(ledger.map((l) => [l.vatRateBp, l.amountCents, l.vatCents, l.country, l.taxTreatment])).toEqual([
      [700, 1070, 70, "DE", "oss"],
      [1900, 2975, 475, "DE", "oss"],
    ]);

    // forfettario_oss: RF19, kein Bollo trotz Betrag ueber 77,47 EUR, Hinweis auf Regime und OSS.
    const fo = await seedOrder({
      treatment: "forfettario_oss",
      regime: "forfettario",
      taxCountry: "FR",
      invoiceRequested: true,
      locale: "fr",
      billing: { name: "Élodie Martin", line1: "1 rue de Rivoli", postalCode: "75001", city: "Paris", province: null, country: "FR" },
      items: [{ qty: 1, net: 10000, vat: 2000, rate: 2000 }],
    });
    const foDoc = await loadInvoice((await issueDocumentForOrder(fo.orderId)).invoiceId);
    expect(foDoc.bolloCents).toBe(0);
    expect(foDoc.legalNotes.join(" ")).toContain("regime forfettario");
    expect(foDoc.legalNotes.join(" ")).toContain("74-sexies");
    expect(at(parseXml(foDoc.fatturapaXml ?? "").header, "CedentePrestatore.DatiAnagrafici.RegimeFiscale")).toBe("RF19");
  });

  it("Gutschrift: centgenau, anteilig je Satz, idempotent, mit TD04-XML", async () => {
    const order = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      customerType: "b2b",
      vatNumber: "09876543210",
      sdiCode: "ABC1234",
      items: [
        { qty: 1, net: 10000, vat: 2200, rate: 2200 },
        { qty: 1, net: 1000, vat: 100, rate: 1000 },
      ],
    });
    const origin = await loadInvoice((await issueDocumentForOrder(order.orderId)).invoiceId);
    expect(origin.totalCents).toBe(13300);

    await expectDomainError(issueCreditNoteForRefund(await seedRefund(order.orderId, 100, "pending")), "refund_not_succeeded");

    const refundId = await seedRefund(order.orderId, 3333);
    const [a, b] = await Promise.all([issueCreditNoteForRefund(refundId), issueCreditNoteForRefund(refundId)]);
    expect(a.invoiceId).toBe(b.invoiceId);
    expect((await issueCreditNoteForRefund(refundId)).invoiceId).toBe(a.invoiceId);

    const credit = await loadInvoice(a.invoiceId);
    expect(credit.type).toBe("credit_note");
    expect(credit.fullNumber).toMatch(/^NC \d{4}\/000001$/);
    expect(credit.relatedInvoiceId).toBe(origin.id);
    expect(credit.refundId).toBe(refundId);
    expect(credit.totalCents).toBe(-3333);
    expect(credit.netCents + credit.taxCents).toBe(-3333);
    expect(credit.lines.reduce((s, l) => s + l.grossCents, 0)).toBe(-3333);
    expect(credit.lines.map((l) => l.rateBp).sort((x, y) => x - y)).toEqual([1000, 2200]);
    for (const line of credit.lines) expect(line.netCents + line.vatCents).toBe(line.grossCents);
    // Proportional zum Brutto je Satz: 3333 * 12200 / 13300 = 3057,3 -> 3057; Rest 276.
    expect(credit.taxBreakdown.find((t) => t.rateBp === 2200)?.grossCents).toBe(-3057);
    expect(credit.taxBreakdown.find((t) => t.rateBp === 1000)?.grossCents).toBe(-276);
    expect(credit.legalNotes[0]).toContain(origin.fullNumber);
    expect(credit.sdiStatus).toBe("pending");

    const { body } = parseXml(credit.fatturapaXml ?? "");
    expect(at(body, "DatiGenerali.DatiGeneraliDocumento.TipoDocumento")).toBe("TD04");
    expect(at(body, "DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento")).toBe("33.33");
    expect(at(body, "DatiGenerali.DatiFattureCollegate.IdDocumento")).toBe(origin.fullNumber);
    const riepilogo = at(body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    expect(riepilogo.reduce((s, r) => s + cents(r.ImponibileImporto) + cents(r.Imposta), 0)).toBe(3333);
    expect(riepilogo.every((r) => cents(r.ImponibileImporto) > 0)).toBe(true);

    const db = await getDb();
    const refundLedger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refundId, refundId));
    expect(refundLedger).toHaveLength(2);
    expect(refundLedger.every((l) => l.type === "refund" && l.amountCents < 0 && l.vatCents < 0)).toBe(true);
    expect(refundLedger.reduce((s, l) => s + l.amountCents, 0)).toBe(-3333);

    // Erstattung des Restbetrags: Netto und IVA gleichen das Ursprungsdokument exakt aus.
    const restId = await seedRefund(order.orderId, 13300 - 3333);
    const rest = await loadInvoice((await issueCreditNoteForRefund(restId)).invoiceId);
    expect(rest.fullNumber).toMatch(/^NC \d{4}\/000002$/);
    expect(credit.totalCents + rest.totalCents).toBe(-origin.totalCents);
    expect(credit.netCents + rest.netCents).toBe(-origin.netCents);
    expect(credit.taxCents + rest.taxCents).toBe(-origin.taxCents);
    const allLedger = await ledgerForOrder(order.orderId);
    expect(allLedger.reduce((s, l) => s + l.amountCents, 0)).toBe(0);
    expect(allLedger.reduce((s, l) => s + l.vatCents, 0)).toBe(0);
  });

  it("Gutschrift zu einem Zahlungsbeleg: Gutschrift-Serie ohne XML; stellt fehlendes Ursprungsdokument aus", async () => {
    const order = await seedOrder({ treatment: "domestic", regime: "ordinario", items: [{ qty: 1, net: 5000, vat: 1100, rate: 2200 }] });
    const refundId = await seedRefund(order.orderId, 6100);
    const credit = await loadInvoice((await issueCreditNoteForRefund(refundId)).invoiceId);
    const origin = await loadInvoice(credit.relatedInvoiceId ?? "");
    expect(origin.type).toBe("receipt");
    expect(credit.type).toBe("credit_note");
    expect(credit.series).toBe("NC");
    expect(credit.fatturapaXml).toBeNull();
    expect(credit.sdiStatus).toBe("not_required");
    expect(credit.taxBreakdown).toEqual([{ rateBp: 2200, netCents: -5000, vatCents: -1100, grossCents: -6100 }]);
  });

  it("forfettario-Gutschrift ueber 77,47 EUR traegt Bollo", async () => {
    const order = await seedOrder({
      treatment: "forfettario_no_vat",
      regime: "forfettario",
      invoiceRequested: true,
      codiceFiscale: "BNCGLI85M41H501X",
      items: [{ qty: 1, net: 20000, vat: 0, rate: 0 }],
    });
    const small = await loadInvoice((await issueCreditNoteForRefund(await seedRefund(order.orderId, 5000))).invoiceId);
    const large = await loadInvoice((await issueCreditNoteForRefund(await seedRefund(order.orderId, 15000))).invoiceId);
    expect(small.bolloCents).toBe(0);
    expect(large.bolloCents).toBe(200);
    expect(large.totalCents).toBe(-15000);
    expect(large.lines[0]?.natura).toBe("N2.2");
  });

  it("FatturaPA: Imposta bleibt innerhalb der SdI-Toleranz (00421), auch bei je Position gerundeter IVA", async () => {
    await updateSettings({ tax: { regime: "ordinario" } });
    // Drei Artikel zu 19,99 EUR brutto (16,39 / 3,60) plus Versand 4,90 brutto (4,02 / 0,88), wie aeltere Bestellungen
    // vor dem Gruppenabgleich: Zeilensumme IVA 11,68, auf 53,19 netto waeren 11,70 geschuldet -> Ausgleichszeile.
    const order = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      customerType: "b2b",
      vatNumber: "IT09876543210",
      sdiCode: "ABC1234",
      items: [
        { qty: 1, net: 1639, vat: 360, rate: 2200 },
        { qty: 1, net: 1639, vat: 360, rate: 2200 },
        { qty: 1, net: 1639, vat: 360, rate: 2200 },
      ],
      shipping: { net: 402, vat: 88, rate: 2200 },
    });
    const doc = await loadInvoice((await issueDocumentForOrder(order.orderId)).invoiceId);
    expect(doc.totalCents).toBe(6487);
    const { body } = parseXml(doc.fatturapaXml ?? "");
    const lines = at(body, "DatiBeniServizi.DettaglioLinee") as XmlObject[];
    expect(lines).toHaveLength(5);
    expect(lines[4]).toMatchObject({ Descrizione: "Arrotondamento IVA", PrezzoTotale: "-0.02", AliquotaIVA: "22.00" });
    const riepilogo = at(body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    expect(riepilogo).toHaveLength(1);
    expect(riepilogo[0]).toMatchObject({ ImponibileImporto: "53.17", Imposta: "11.70" });
    for (const r of riepilogo) {
      expect(Math.abs(cents(r.Imposta) - Math.round((cents(r.ImponibileImporto) * Number(r.AliquotaIVA)) / 100))).toBeLessThanOrEqual(1);
    }
    expect(riepilogo.reduce((s, r) => s + cents(r.ImponibileImporto) + cents(r.Imposta), 0)).toBe(doc.totalCents);
    expect(lines.reduce((s, l) => s + cents(l.PrezzoTotale), 0)).toBe(cents(riepilogo[0]?.ImponibileImporto));
    expect(cents(at(body, "DatiGenerali.DatiGeneraliDocumento.ImportoTotaleDocumento"))).toBe(doc.totalCents);

    // Gutschrift ueber den vollen Betrag: gleiche Pruefung mit positiven Betraegen (TD04).
    const credit = await loadInvoice((await issueCreditNoteForRefund(await seedRefund(order.orderId, 6487))).invoiceId);
    const creditXml = parseXml(credit.fatturapaXml ?? "");
    const creditRiepilogo = at(creditXml.body, "DatiBeniServizi.DatiRiepilogo") as XmlObject[];
    for (const r of creditRiepilogo) {
      expect(Math.abs(cents(r.Imposta) - Math.round((cents(r.ImponibileImporto) * Number(r.AliquotaIVA)) / 100))).toBeLessThanOrEqual(1);
    }
    expect(creditRiepilogo.reduce((s, r) => s + cents(r.ImponibileImporto) + cents(r.Imposta), 0)).toBe(6487);

    // Bereits abgestimmte Dokumente erhalten keine Ausgleichszeile.
    const clean = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      customerType: "b2b",
      vatNumber: "IT09876543210",
      sdiCode: "ABC1234",
      items: [
        { qty: 1, net: 1638, vat: 361, rate: 2200 },
        { qty: 1, net: 1639, vat: 360, rate: 2200 },
        { qty: 1, net: 1639, vat: 360, rate: 2200 },
      ],
    });
    const cleanDoc = await loadInvoice((await issueDocumentForOrder(clean.orderId)).invoiceId);
    const cleanLines = at(parseXml(cleanDoc.fatturapaXml ?? "").body, "DatiBeniServizi.DettaglioLinee") as XmlObject[];
    expect(cleanLines).toHaveLength(3);
  });

  it("unvollstaendige Stammdaten: Dokument entsteht ohne XML und wird spaeter vervollstaendigt", async () => {
    const before = (await getSettings()).tax.fatturapaProgressive;
    await updateSettings({ company: { vatNumber: "" } });
    const order = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      customerType: "b2b",
      vatNumber: "09876543210",
      sdiCode: "ABC1234",
      items: [{ qty: 1, net: 1000, vat: 220, rate: 2200 }],
    });
    const { invoiceId } = await issueDocumentForOrder(order.orderId);
    const doc = await loadInvoice(invoiceId);
    expect(doc.type).toBe("invoice");
    expect(doc.fatturapaXml).toBeNull();
    expect(doc.fatturapaFilename).toBeNull();
    expect(doc.sdiStatus).toBe("pending");
    expect((await getSettings()).tax.fatturapaProgressive).toBe(before);
    await expectDomainError(regenerateFatturapaXml(invoiceId), "company_profile_incomplete");
    await expectDomainError(markInvoiceExported(invoiceId), "fatturapa_missing");

    await updateSettings({ company: { vatNumber: "01234567890" } });
    const { filename } = await regenerateFatturapaXml(invoiceId);
    const fixed = await getInvoice(invoiceId);
    expect(fixed?.fatturapaFilename).toBe(filename);
    expect(fixed?.fatturapaXml).toContain("<IdCodice>01234567890</IdCodice>");
    expect((await getSettings()).tax.fatturapaProgressive).toBe(before + 1);

    await markInvoiceExported(invoiceId);
    expect((await getInvoice(invoiceId))?.sdiStatus).toBe("exported");
    await markInvoiceExported(invoiceId);
    await expectDomainError(regenerateFatturapaXml(invoiceId), "fatturapa_already_transmitted");
    await setSdiResult(invoiceId, "delivered", "SDI-123456");
    const delivered = await getInvoice(invoiceId);
    expect(delivered?.sdiStatus).toBe("delivered");
    expect(delivered?.sdiIdentifier).toBe("SDI-123456");

    const now = new Date();
    const entries = await exportFatturapaZipEntries(new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 86_400_000));
    expect(entries.find((e) => e.invoiceId === invoiceId)?.filename).toBe(filename);
    expect(new Set(entries.map((e) => e.filename)).size).toBe(entries.length);
    expect(entries.every((e) => e.xml.includes("FatturaElettronicaHeader"))).toBe(true);

    const listed = await listInvoices({ type: "invoice", search: "Verdi" }, { page: 1, pageSize: 5 });
    expect(listed.total).toBe(1);
    expect(listed.items[0]?.hasFatturapaXml).toBe(true);
    const receipts = await listInvoices({ type: "receipt" }, { pageSize: 5 });
    expect(receipts.total).toBeGreaterThanOrEqual(13);
    expect(receipts.items).toHaveLength(5);
  });

  it("rendert PDFs in allen Sprachen, mit Sonderzeichen und Seitenumbruch", async () => {
    const db = await getDb();
    const all = await db.select({ id: invoices.id, locale: invoices.locale, type: invoices.type }).from(invoices);
    const locales = new Set<string>();
    for (const row of all) {
      if (locales.has(`${row.locale}:${row.type}`)) continue;
      locales.add(`${row.locale}:${row.type}`);
      const pdf = await renderInvoicePdf(row.id);
      expect(Buffer.from(pdf.bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
      expect(pdf.bytes.length).toBeGreaterThan(1024);
      expect(pdf.filename).toMatch(/^(FT|NC|RC)-\d{4}-\d{6}\.pdf$/);
    }

    const many = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      locale: "es",
      customerType: "b2b",
      vatNumber: "09876543210",
      billing: { name: "Zażółć gęślą jaźń", company: "Ελληνικά ΑΕ \u{1F600} 日本", line1: "Übergröße-Straße 1\nHinterhof" },
      items: Array.from({ length: 70 }, (_, i) => ({
        name: `Artículo número ${i + 1} con una descripción deliberadamente larga para forzar el salto de línea en la tabla – „prueba“ ✓`,
        qty: 1,
        net: 1000,
        vat: 220,
        rate: 2200,
      })),
    });
    const { invoiceId } = await issueDocumentForOrder(many.orderId);
    const pdf = await renderInvoicePdf(invoiceId);
    const raw = Buffer.from(pdf.bytes).toString("latin1");
    expect(raw.startsWith("%PDF-")).toBe(true);
    expect(pdf.bytes.length).toBeGreaterThan(1024);
    expect((await PDFDocument.load(pdf.bytes)).getPageCount()).toBeGreaterThanOrEqual(3);
    await expectDomainError(renderInvoicePdf("00000000-0000-4000-8000-000000000000"), "invoice_not_found");
  });

  it("recordLedgerEntry ist idempotent und nimmt an fremden Transaktionen teil", async () => {
    const db = await getDb();
    const entry = { date: new Date("2025-03-15T12:00:00Z"), type: "stripe_fee" as const, description: "Stripe fee", amountCents: -150, dedupeKey: "test:fee:1" };
    await recordLedgerEntry(entry);
    await recordLedgerEntry({ ...entry, amountCents: -999 });
    const rows = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "test:fee:1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amountCents).toBe(-150);
    expect(rows[0]?.date).toBe("2025-03-15");

    await expect(
      db.transaction(async (tx) => {
        await recordLedgerEntry({ ...entry, dedupeKey: "test:fee:rollback" }, tx);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "test:fee:rollback"))).toHaveLength(0);
    // Mitternacht in Rom zaehlt zum italienischen Kalendertag.
    await recordLedgerEntry({ ...entry, date: new Date("2025-06-30T22:30:00Z"), dedupeKey: "test:fee:tz" });
    const [tz] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "test:fee:tz"));
    expect(tz?.date).toBe("2025-07-01");
    await expectDomainError(recordLedgerEntry({ ...entry, dedupeKey: "" }), "invalid_input");
  });
});
