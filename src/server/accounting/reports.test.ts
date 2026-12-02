import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { ledgerEntries } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { updateSettings } from "@/server/settings";
import {
  createExpense,
  deleteExpense,
  exportCorrispettiviCsv,
  exportForfettarioOverviewCsv,
  exportInvoicesCsv,
  exportLedgerCsv,
  exportOssReportCsv,
  exportProfitAndLossCsv,
  exportVatSummaryCsv,
  getCorrispettiviRegister,
  getForfettarioOverview,
  getOssReport,
  getProfitAndLoss,
  getVatSummary,
  issueCreditNoteForRefund,
  issueDocumentForOrder,
  listExpenses,
  recordLedgerEntry,
  updateExpense,
} from "./index";
import { romeDate } from "./shared";
import { completeCompanyProfile, seedOrder, seedRefund } from "./test-helpers";

const today = romeDate(new Date());
const year = Number(today.slice(0, 4));
const quarter = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
const yearStart = new Date(Date.UTC(year, 0, 1, 12));
const yearEnd = new Date(Date.UTC(year, 11, 31, 12));

function parseCsv(csv: string): string[][] {
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  return csv
    .slice(1)
    .split("\r\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split(";"));
}

describe("accounting: Auswertungen (regime ordinario mit OSS)", () => {
  let receiptOrderId = "";

  beforeAll(async () => {
    await createTestDb();
    await completeCompanyProfile("ordinario");

    // OSS: Deutschland 19 % und 7 %, Frankreich 20 %.
    const de = await seedOrder({
      treatment: "oss",
      regime: "ordinario",
      taxCountry: "DE",
      billing: { country: "DE", city: "Berlin", postalCode: "10115", province: null },
      items: [
        { qty: 1, net: 10000, vat: 1900, rate: 1900 },
        { qty: 1, net: 1000, vat: 70, rate: 700 },
      ],
    });
    const fr = await seedOrder({
      treatment: "oss",
      regime: "ordinario",
      taxCountry: "FR",
      billing: { country: "FR", city: "Paris", postalCode: "75001", province: null },
      items: [{ qty: 2, net: 5000, vat: 1000, rate: 2000 }],
    });
    const gr = await seedOrder({
      treatment: "oss",
      regime: "ordinario",
      taxCountry: "GR",
      billing: { country: "GR", city: "Athina", postalCode: "10431", province: null },
      items: [{ qty: 1, net: 1000, vat: 240, rate: 2400 }],
    });
    // Inland: Zahlungsbeleg (Corrispettivi) und Rechnung.
    const itReceipt = await seedOrder({ treatment: "domestic", regime: "ordinario", items: [{ qty: 1, net: 10000, vat: 2200, rate: 2200 }] });
    const itInvoice = await seedOrder({
      treatment: "domestic",
      regime: "ordinario",
      customerType: "b2b",
      vatNumber: "09876543210",
      sdiCode: "ABC1234",
      items: [{ qty: 1, net: 20000, vat: 4400, rate: 2200 }],
    });
    const rc = await seedOrder({
      treatment: "reverse_charge",
      regime: "ordinario",
      taxCountry: "DE",
      customerType: "b2b",
      vatNumber: "DE123456789",
      billing: { country: "DE", city: "Berlin", postalCode: "10115", province: null },
      items: [{ qty: 1, net: 30000, vat: 0, rate: 0 }],
    });
    receiptOrderId = itReceipt.orderId;
    for (const order of [de, fr, gr, itReceipt, itInvoice, rc]) await issueDocumentForOrder(order.orderId);

    // Gutschriften: DE vollstaendig fuer den 7-%-Anteil nicht moeglich -> Teilerstattung 1190 (anteilig), IT-Beleg 1220.
    await issueCreditNoteForRefund(await seedRefund(de.orderId, 1297));
    await issueCreditNoteForRefund(await seedRefund(itReceipt.orderId, 1220));
  });
  afterAll(async () => {
    await closeDb();
  });

  it("OSS-Bericht: je Land und Satz, abzueglich Gutschriften", async () => {
    const report = await getOssReport(year, quarter);
    expect(report.rows.map((r) => `${r.country}/${r.ossCountryCode}/${r.rateBp}`)).toEqual(["DE/DE/700", "DE/DE/1900", "FR/FR/2000", "GR/EL/2400"]);
    // Erstattung 1297 anteilig: 1297 * 11900 / 12970 = 1190 (19 %), 107 (7 %).
    const de19 = report.rows.find((r) => r.country === "DE" && r.rateBp === 1900);
    const de7 = report.rows.find((r) => r.country === "DE" && r.rateBp === 700);
    expect(de19).toMatchObject({ netCents: 9000, vatCents: 1710, grossCents: 10710 });
    expect(de7).toMatchObject({ netCents: 900, vatCents: 63, grossCents: 963 });
    expect(report.rows.find((r) => r.country === "FR")).toMatchObject({ netCents: 5000, vatCents: 1000 });
    expect(report.totalVatCents).toBe(1710 + 63 + 1000 + 240);
    expect(report.totalNetCents).toBe(9000 + 900 + 5000 + 1000);
    // Inlands- und Reverse-Charge-Umsaetze erscheinen nicht.
    expect(report.rows.some((r) => r.country === "IT")).toBe(false);

    const other = await getOssReport(year - 1, quarter);
    expect(other.rows).toEqual([]);
    await expect(getOssReport(year, 5)).rejects.toBeInstanceOf(DomainError);

    const csv = parseCsv(await exportOssReportCsv(year, quarter));
    expect(csv[0]).toEqual(["Periodo", "Stato membro di consumo", "Codice OSS", "Aliquota %", "Imponibile", "IVA", "Totale"]);
    expect(csv[2]).toEqual([`${year}-Q${quarter}`, "DE", "DE", "19,00", "90,00", "17,10", "107,10"]);
    expect(csv.at(-1)?.[1]).toBe("TOTALE");
  });

  it("Corrispettivi-Register: Tagessummen der Belege ohne Rechnung", async () => {
    const now = new Date();
    const register = await getCorrispettiviRegister(now, now);
    const domestic = register.rows.filter((r) => r.taxTreatment === "domestic");
    expect(domestic).toEqual([
      {
        date: today,
        taxTreatment: "domestic",
        country: "IT",
        rateBp: 2200,
        salesGrossCents: 12200,
        refundsGrossCents: 1220,
        netCents: 9000,
        vatCents: 1980,
        grossCents: 10980,
      },
    ]);
    // OSS-Belege separat je Land/Satz; die B2B-Rechnungen fehlen.
    expect(register.rows.filter((r) => r.taxTreatment === "oss").map((r) => `${r.country}/${r.rateBp}`)).toEqual(["DE/700", "DE/1900", "FR/2000", "GR/2400"]);
    expect(register.rows.some((r) => r.taxTreatment === "reverse_charge")).toBe(false);
    expect(register.totalGrossCents).toBe(register.rows.reduce((s, r) => s + r.grossCents, 0));
    const csv = parseCsv(await exportCorrispettiviCsv(now, now));
    expect(csv[0]?.[0]).toBe("Data");
    expect(csv.some((row) => row[1] === "domestic" && row[4] === "122,00" && row[5] === "12,20")).toBe(true);
    await expect(getCorrispettiviRegister(yearEnd, yearStart)).rejects.toBeInstanceOf(DomainError);
  });

  it("Ausgaben halten das Journal synchron; IVA-Liquidation und GuV", async () => {
    const expense = await createExpense({
      date: today,
      vendor: "=Hosting SRL",
      description: "Server",
      category: "it",
      documentNumber: "A-1",
      netCents: 10000,
      vatCents: 2200,
      vendorCountry: "it",
    });
    expect(expense.totalCents).toBe(12200);
    const db = await getDb();
    const entryOf = async (id: string) => (await db.select().from(ledgerEntries).where(eq(ledgerEntries.expenseId, id)))[0];
    expect(await entryOf(expense.id)).toMatchObject({ type: "expense", amountCents: -12200, vatCents: -2200, date: today, country: "IT" });

    const sumOf = async (id: string) => {
      const rows = await db.select().from(ledgerEntries).where(eq(ledgerEntries.expenseId, id));
      return { amountCents: rows.reduce((s, r) => s + r.amountCents, 0), vatCents: rows.reduce((s, r) => s + r.vatCents, 0), count: rows.length };
    };
    const meta = { reason: "Rechnung korrigiert", actorId: null };
    const updated = await updateExpense(expense.id, { netCents: 5000, vatCents: 1100 }, meta);
    expect(updated.totalCents).toBe(6100);
    // Unveraenderliches Journal: Original + Storno + neue Buchung.
    expect(await sumOf(expense.id)).toEqual({ amountCents: -6100, vatCents: -1100, count: 3 });
    await expect(updateExpense(expense.id, { totalCents: 1 }, meta)).rejects.toMatchObject({ code: "expense_total_mismatch" });
    await expect(updateExpense(expense.id, { netCents: 1 }, { reason: "" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createExpense({ date: "2026-02-30", vendor: "x", description: "y", category: "z", netCents: 1 })).rejects.toMatchObject({ code: "invalid_input" });

    const temp = await createExpense({ date: today, vendor: "Temp", description: "wird geloescht", category: "misc", netCents: 999 });
    expect((await listExpenses({ from: today, to: today })).total).toBe(2);
    expect((await listExpenses({ search: "hosting" })).items.map((e) => e.id)).toEqual([expense.id]);
    await deleteExpense(temp.id, meta);
    expect(await sumOf(temp.id)).toEqual({ amountCents: 0, vatCents: 0, count: 2 });
    await expect(deleteExpense(temp.id, meta)).rejects.toMatchObject({ code: "expense_not_found" });
    const listed = await listExpenses();
    expect(listed.total).toBe(1);
    expect(listed.totalCents).toBe(6100);

    // Kosten aus anderen Modulen.
    await recordLedgerEntry({ date: new Date(), type: "supplier_cost", description: "PO", amountCents: -12200, vatCents: -2200, dedupeKey: "t:po:1" });
    await recordLedgerEntry({ date: new Date(), type: "shipping_cost", description: "Versand", amountCents: -610, vatCents: -110, dedupeKey: "t:ship:1" });
    await recordLedgerEntry({ date: new Date(), type: "stripe_fee", description: "Stripe", amountCents: -300, dedupeKey: "t:fee:1" });
    await recordLedgerEntry({ date: new Date(), type: "payout", description: "Auszahlung", amountCents: -50000, dedupeKey: "t:payout:1" });

    const vat = await getVatSummary(yearStart, yearEnd);
    expect(vat.applicable).toBe(true);
    // Inland: 2200 + 4400 - 220 (Gutschrift 1220 brutto).
    expect(vat.debitByRate).toEqual([{ rateBp: 2200, netCents: 10000 + 20000 - 1000, vatCents: 6380 }]);
    expect(vat.debitCents).toBe(6380);
    expect(vat.creditCents).toBe(1100 + 2200 + 110);
    expect(vat.balanceCents).toBe(6380 - 3410);
    expect(vat.months).toHaveLength(12);
    expect(vat.quarters).toHaveLength(4);
    expect(vat.months.find((m) => m.period === today.slice(0, 7))).toMatchObject({ debitCents: 6380, creditCents: 3410, balanceCents: 2970 });
    expect(vat.quarters.find((q) => q.period === `${year}-Q${quarter}`)?.balanceCents).toBe(2970);
    expect(vat.months.reduce((s, m) => s + m.balanceCents, 0)).toBe(vat.balanceCents);
    expect(vat.reverseChargeNetCents).toBe(30000);
    expect(vat.ossNetCents).toBe(9000 + 900 + 5000 + 1000);

    const pl = await getProfitAndLoss(yearStart, yearEnd);
    const revenue = 9000 + 900 + 5000 + 1000 + 29000 + 30000;
    expect(pl.costsNetOfVat).toBe(true);
    expect(pl.revenueNetCents).toBe(revenue);
    expect(pl.costOfGoodsCents).toBe(10000);
    expect(pl.shippingCostCents).toBe(500);
    expect(pl.stripeFeeCents).toBe(300);
    expect(pl.otherExpenseCents).toBe(5000);
    expect(pl.grossProfitCents).toBe(revenue - 10500);
    expect(pl.resultCents).toBe(revenue - 10500 - 5300);
    expect(pl.months).toHaveLength(12);
    expect(pl.months.reduce((s, m) => s + m.resultCents, 0)).toBe(pl.resultCents);

    // Regime forfettario: Kosten brutto (Vorsteuer nicht abziehbar).
    await updateSettings({ tax: { regime: "forfettario" } });
    const plForfettario = await getProfitAndLoss(yearStart, yearEnd);
    expect(plForfettario.costOfGoodsCents).toBe(12200);
    expect(plForfettario.otherExpenseCents).toBe(6100);
    expect((await getVatSummary(yearStart, yearEnd)).applicable).toBe(false);
    await updateSettings({ tax: { regime: "ordinario" } });

    // Auslaendische Umsatzsteuer (deutsche Quittung) ist keine IVA a credito, sondern nur nachrichtlich.
    const foreign = await createExpense({
      date: today,
      vendor: "Berlin Supplies GmbH",
      description: "Verpackung",
      category: "misc",
      netCents: 10000,
      vatCents: 1900,
      vendorCountry: "DE",
    });
    expect(await entryOf(foreign.id)).toMatchObject({ type: "expense", amountCents: -11900, vatCents: -1900, country: "DE" });
    const vatWithForeign = await getVatSummary(yearStart, yearEnd);
    expect(vatWithForeign.creditCents).toBe(3410);
    expect(vatWithForeign.foreignVatCents).toBe(1900);
    expect(vatWithForeign.balanceCents).toBe(6380 - 3410);
    expect(vatWithForeign.months.find((m) => m.period === today.slice(0, 7))).toMatchObject({ creditCents: 3410, balanceCents: 2970 });
    expect(vat.foreignVatCents).toBe(0);

    // CSV: BOM, Semikolon, Dezimalkomma, Schutz vor Formeln.
    const ledgerCsv = parseCsv(await exportLedgerCsv(yearStart, yearEnd));
    expect(ledgerCsv[0]?.slice(0, 5)).toEqual(["Data", "Tipo", "Descrizione", "Importo", "di cui IVA"]);
    // Erste Buchung der Ausgabe (Original); die Korrektur steht als Storno + Neubuchung daneben.
    const expenseRow = ledgerCsv.find((row) => row[1] === "expense" && row[3] === "-61,00");
    expect(ledgerCsv.some((row) => row[1] === "expense" && row[3] === "122,00" && row[2]?.startsWith("Storno:"))).toBe(true);
    expect(expenseRow?.[2]).toBe("'=Hosting SRL - Server");
    expect(expenseRow?.[3]).toBe("-61,00");
    expect(expenseRow?.[4]).toBe("-11,00");
    expect(parseCsv(await exportLedgerCsv(yearStart, yearEnd, ["payout"]))).toHaveLength(2);
    const invoicesCsv = parseCsv(await exportInvoicesCsv({ type: "credit_note" }));
    expect(invoicesCsv).toHaveLength(3);
    expect(invoicesCsv[1]?.[1]).toBe("credit_note");
    expect(invoicesCsv.slice(1).map((row) => row[13]).sort()).toEqual(["-12,20", "-12,97"]);
    expect(invoicesCsv[1]?.[16]).toMatch(/^RC \d{4}\/\d{6}$/);
    const vatCsv = parseCsv(await exportVatSummaryCsv(yearStart, yearEnd));
    expect(vatCsv.find((row) => row[0] === "Totale")?.slice(3)).toEqual(["63,80", "34,10", "29,70"]);
    expect(vatCsv.find((row) => row[0] === "IVA estera su acquisti (non detraibile)")?.[4]).toBe("19,00");
    expect(parseCsv(await exportProfitAndLossCsv(yearStart, yearEnd)).at(-1)?.[0]).toBe("TOTALE");
    expect(receiptOrderId).not.toBe("");
  });
});

describe("accounting: regime forfettario", () => {
  beforeEach(async () => {
    await createTestDb();
    await completeCompanyProfile("forfettario");
  });
  afterAll(async () => {
    await closeDb();
  });

  const book = async (key: string, amountCents: number, vatCents = 0, type: "sale" | "refund" = "sale"): Promise<void> => {
    await recordLedgerEntry({ date: new Date(), type, description: key, amountCents, vatCents, dedupeKey: `t:${key}` });
  };

  it("Warnstufen bei 80 %, 100 % und 100.000 EUR", async () => {
    await book("a", 6_799_999);
    let o = await getForfettarioOverview(year);
    expect(o.estimate).toBe(true);
    expect(o.warningLevel).toBe("ok");
    expect(o.limitCents).toBe(8_500_000);
    expect(o.utilizationBp).toBe(7999);

    await book("b", 1);
    o = await getForfettarioOverview(year);
    expect(o.warningLevel).toBe("warning");
    expect(o.utilizationBp).toBe(8000);
    expect(o.remainingCents).toBe(1_700_000);

    await book("c", 1_699_999);
    expect((await getForfettarioOverview(year)).warningLevel).toBe("warning");
    await book("d", 1);
    o = await getForfettarioOverview(year);
    expect(o.warningLevel).toBe("limit_exceeded");
    expect(o.remainingCents).toBe(0);

    await book("e", 1_499_999);
    expect((await getForfettarioOverview(year)).warningLevel).toBe("limit_exceeded");
    await book("f", 1);
    o = await getForfettarioOverview(year);
    expect(o.revenueCents).toBe(10_000_000);
    expect(o.warningLevel).toBe("immediate_exit");

    // Erstattungen senken die Einnahmen (Kassenprinzip).
    await book("g", -2_000_000, 0, "refund");
    o = await getForfettarioOverview(year);
    expect(o.collectedCents).toBe(10_000_000);
    expect(o.refundedCents).toBe(2_000_000);
    expect(o.revenueCents).toBe(8_000_000);
    expect(o.warningLevel).toBe("warning");
    expect((await getForfettarioOverview(year - 1)).revenueCents).toBe(0);
  });

  it("schaetzt Einkommen, INPS und imposta sostitutiva laut Einstellungen; OSS-IVA ist keine Einnahme", async () => {
    await updateSettings({ tax: { forfettarioCoefficientBp: 4000, forfettarioSubstituteTaxBp: 500, inpsRateBp: 2448 } });
    await book("net", 4_000_000);
    await book("oss", 1_200_000, 200_000);
    const o = await getForfettarioOverview(year);
    expect(o.revenueCents).toBe(5_000_000);
    expect(o.taxableIncomeCents).toBe(2_000_000);
    expect(o.estimatedInpsCents).toBe(489_600);
    expect(o.estimatedSubstituteTaxCents).toBe(75_520);
    expect(o.months).toHaveLength(12);
    expect(o.months.at(-1)?.cumulativeCents).toBe(5_000_000);

    const csv = parseCsv(await exportForfettarioOverviewCsv(year));
    expect(csv.find((row) => row[0] === "Ricavi per cassa")?.[1]).toBe("50000,00");
    expect(csv.find((row) => row[0] === "Imposta sostitutiva (stima)")?.[1]).toBe("755,20");
  });

  it("zaehlt die geschuldete imposta di bollo des Jahres", async () => {
    const order = await seedOrder({
      treatment: "forfettario_no_vat",
      regime: "forfettario",
      invoiceRequested: true,
      codiceFiscale: "BNCGLI85M41H501X",
      items: [{ qty: 1, net: 10000, vat: 0, rate: 0 }],
    });
    await issueDocumentForOrder(order.orderId);
    const o = await getForfettarioOverview(year);
    expect(o.revenueCents).toBe(10000);
    expect(o.bolloCents).toBe(200);
    expect(o.bolloDocuments).toBe(1);
  });
});
