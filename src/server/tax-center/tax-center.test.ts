import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { auditLog, invoices, taxDeadlines, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { recordLedgerEntry } from "@/server/accounting";
import { updateSettings } from "@/server/settings";
import {
  approveF24,
  computeInpsAmounts,
  estimateInps,
  estimateTaxReserve,
  generateDeadlines,
  getF24Draft,
  getTaxCenterConfig,
  liquidateVat,
  listDeadlines,
  listF24Drafts,
  markF24PaidExternally,
  prepareF24,
  progressiveTax,
  setInpsParameters,
  setIrpefParameters,
  updateDeadlineStatus,
  updateTaxCenterGeneral,
} from "./index";

/*
 * Alle Beitragssaetze und Grenzen in diesem Test sind frei gewaehlte Testwerte, keine realen INPS-/IRPEF-Werte.
 */
let ownerId = "";
const actor = () => ({ id: ownerId, email: "owner@example.com", ip: null });

beforeAll(async () => {
  await createTestDb();
  const db = await getDb();
  const [owner] = await db.insert(users).values({ email: "owner@example.com", name: "Owner", role: "owner" }).returning({ id: users.id });
  ownerId = owner?.id ?? "";
  await updateSettings({ tax: { regime: "forfettario", ossRegistered: false, forfettarioCoefficientBp: 4000, forfettarioSubstituteTaxBp: 1500 } });
  // Umsatz 2025: 50.000,00 EUR (forfettario, ohne IVA).
  await recordLedgerEntry({ date: new Date("2025-04-10T10:00:00Z"), type: "sale", description: "Verkaeufe", amountCents: 5_000_000, vatCents: 0, dedupeKey: "tc:sale:2025" });
});

afterAll(async () => {
  await closeDb();
});

describe("Berechnungen (rein)", () => {
  it("INPS: Fixbeitrag + Prozentsatz ueber Minimale, Obergrenze, 35-%-Reduzierung", () => {
    const params = { minimumIncomeCents: 1_000_000, fixedContributionCents: 400_000, rateBp: 2400, maxIncomeCents: null };
    expect(computeInpsAmounts(500_000, params, false)).toEqual({ fixedCents: 400_000, percentageCents: 0, totalCents: 400_000 });
    expect(computeInpsAmounts(2_000_000, params, false)).toEqual({ fixedCents: 400_000, percentageCents: 240_000, totalCents: 640_000 });
    expect(computeInpsAmounts(2_000_000, { ...params, maxIncomeCents: 1_500_000 }, false).percentageCents).toBe(120_000);
    expect(computeInpsAmounts(2_000_000, params, true)).toEqual({ fixedCents: 260_000, percentageCents: 156_000, totalCents: 416_000 });
  });

  it("progressive Stufen", () => {
    const brackets = [
      { upToCents: 1_000_000, rateBp: 2000 },
      { upToCents: 3_000_000, rateBp: 3000 },
      { upToCents: null, rateBp: 4000 },
    ];
    expect(progressiveTax(0, brackets)).toBe(0);
    expect(progressiveTax(500_000, brackets)).toBe(100_000);
    expect(progressiveTax(4_000_000, brackets)).toBe(200_000 + 600_000 + 400_000);
  });
});

describe("Schaetzungen", () => {
  it("ohne Jahresparameter ist INPS unbekannt; die Ruecklage nennt den fehlenden Abzug", async () => {
    const inps = await estimateInps(2025);
    expect(inps).toMatchObject({ estimate: true, year: 2025, amountCents: null, unknown: ["inps.parameters"] });
    expect(inps.basis.find((b) => b.label === "income")?.amountCents).toBe(2_000_000);
    const reserve = await estimateTaxReserve(2025);
    expect(reserve.estimate).toBe(true);
    expect(reserve.amountCents).toBe(300_000);
    expect(reserve.unknown).toContain("inps.parameters");
    expect(reserve.notes).toContain("inps_not_deducted");
  });

  it("mit Parametern: INPS und Ruecklage nach Abzug; Quelle ist Pflicht", async () => {
    await expect(setInpsParameters(2025, { minimumIncomeCents: 1, fixedContributionCents: 1, rateBp: 1, maxIncomeCents: null, source: "" })).rejects.toMatchObject({ code: "invalid_input" });
    await setInpsParameters(2025, { minimumIncomeCents: 1_000_000, fixedContributionCents: 400_000, rateBp: 2400, maxIncomeCents: null, source: "Testwerte" });
    const inps = await estimateInps(2025);
    expect(inps.amountCents).toBe(640_000);
    expect(inps.notes).toContain("source: Testwerte");
    expect(inps.notes).toContain("inps_no_max_income");
    const reserve = await estimateTaxReserve(2025);
    // (2.000.000 - 640.000) x 15 %
    expect(reserve.amountCents).toBe(204_000);
    expect(reserve.unknown).toEqual([]);

    await updateTaxCenterGeneral({ inpsReduction35: true });
    expect((await estimateInps(2025)).amountCents).toBe(416_000);
    await updateTaxCenterGeneral({ inpsReduction35: false });
  });

  it("ordinario: ohne IRPEF-Stufen unbekannt, mit Stufen berechnet", async () => {
    await updateSettings({ tax: { regime: "ordinario" } });
    const unknown = await estimateTaxReserve(2025);
    expect(unknown.amountCents).toBeNull();
    expect(unknown.unknown).toContain("irpef.brackets");
    await expect(setIrpefParameters(2025, { brackets: [{ upToCents: null, rateBp: 1000 }, { upToCents: 5, rateBp: 1 }], source: "Test" })).rejects.toMatchObject({
      code: "invalid_input",
    });
    await setIrpefParameters(2025, { brackets: [{ upToCents: 1_000_000, rateBp: 2000 }, { upToCents: null, rateBp: 3000 }], source: "Testwerte" });
    const known = await estimateTaxReserve(2025);
    expect(known.amountCents).not.toBeNull();
    expect(known.estimate).toBe(true);
    await updateSettings({ tax: { regime: "forfettario" } });
    expect((await getTaxCenterConfig()).irpef["2025"]?.source).toBe("Testwerte");
  });
});

describe("Steuerkalender in der Datenbank", () => {
  it("legt Fristen idempotent an und laesst den Status von Hand setzen", async () => {
    const first = await generateDeadlines(2026);
    expect(first.created).toBeGreaterThan(5);
    expect((await generateDeadlines(2026)).created).toBe(0);
    const list = await listDeadlines({ from: "2026-01-01", to: "2026-12-31" });
    expect(list.length).toBe(first.total);
    const saldo = list.find((d) => d.kind === "imposta_sostitutiva_saldo");
    expect(saldo).toMatchObject({ dueDate: "2026-06-30", status: "open" });
    const updated = await updateDeadlineStatus({ id: saldo?.id ?? "", status: "skipped", notes: "Testnotiz" }, actor());
    expect(updated).toMatchObject({ status: "skipped", notes: "Testnotiz" });
    // Erneutes Erzeugen ueberschreibt den Status nicht.
    await generateDeadlines(2026);
    expect((await listDeadlines({ from: "2026-06-30", to: "2026-06-30", status: "skipped" })).map((d) => d.id)).toEqual([saldo?.id]);
    await updateDeadlineStatus({ id: saldo?.id ?? "", status: "open" }, actor());
    await expect(updateDeadlineStatus({ id: "00000000-0000-4000-8000-000000000000", status: "paid" }, actor())).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("F24-Vorbereitung", () => {
  it("Entwurf aus Schaetzungen -> Freigabe -> extern bezahlt; nie Zahlung oder Uebermittlung", async () => {
    const draft = await prepareF24("2026-06", ownerId);
    expect(draft.estimate).toBe(true);
    const byCode = (code: string, installment?: string) => draft.lines.find((l) => l.taxCode === code && (installment === undefined || l.installment === installment));
    expect(byCode("1792")).toMatchObject({ section: "erario", referenceYear: "2025", debitCents: 204_000 });
    expect(byCode("1790")).toMatchObject({ referenceYear: "2026", debitCents: 102_000 });
    expect(byCode("CP", "saldo")).toMatchObject({ section: "inps", referenceYear: "2025", debitCents: 240_000 });
    expect(byCode("CP", "1")).toMatchObject({ referenceYear: "2026", debitCents: 120_000 });
    expect(draft.totalCents).toBe(666_000);

    const stored = await getF24Draft(draft.draftId);
    expect(stored).toMatchObject({ status: "draft", period: "2026-06", totalCents: 666_000 });
    expect(stored?.notes).toContain("estimate_no_payment_no_transmission");
    expect(stored?.notes).toContain("saldo_without_recorded_acconti:2025");
    expect(stored?.taxDeadlineId).not.toBeNull();

    // Neu berechnen ersetzt den Entwurf (kein zweiter Datensatz).
    const again = await prepareF24("2026-06", ownerId);
    expect(again.draftId).toBe(draft.draftId);
    expect((await listF24Drafts()).filter((d) => d.period === "2026-06")).toHaveLength(1);

    await expect(markF24PaidExternally(draft.draftId, {}, actor())).rejects.toMatchObject({ code: "invalid_transition" });
    const approved = await approveF24(draft.draftId, actor());
    expect(approved).toMatchObject({ status: "approved_by_owner", approvedBy: ownerId });
    await expect(approveF24(draft.draftId, actor())).rejects.toMatchObject({ code: "f24_not_editable" });
    await expect(prepareF24("2026-06", ownerId)).rejects.toMatchObject({ code: "f24_not_editable" });

    const paid = await markF24PaidExternally(draft.draftId, { paidAt: "2026-06-29", note: "Homebanking" }, actor());
    expect(paid.status).toBe("paid_externally");
    expect(paid.paidAt?.toISOString().slice(0, 10)).toBe("2026-06-29");
    const db = await getDb();
    const [deadline] = await db.select().from(taxDeadlines).where(eq(taxDeadlines.id, paid.taxDeadlineId ?? ""));
    expect(deadline?.status).toBe("paid");
    const actions = (await db.select().from(auditLog).where(eq(auditLog.entity, "f24_draft"))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["tax.f24.prepared", "tax.f24.approved", "tax.f24.paid_externally"]));
  });

  it("November: zweite Acconti; unbekannte Betraege werden ausgewiesen statt erfunden", async () => {
    const nov = await prepareF24("2026-11", ownerId);
    expect(nov.lines.find((l) => l.taxCode === "1791")?.debitCents).toBe(102_000);
    expect(nov.lines.find((l) => l.taxCode === "CP")?.debitCents).toBe(120_000);
    // INPS-Fixbeitraege 2026: keine Parameter -> nicht enthalten, aber vermerkt.
    expect(nov.lines.some((l) => l.taxCode === "CF")).toBe(false);
    expect((await getF24Draft(nov.draftId))?.notes).toContain("omitted_unknown_amount:CF");
  });

  it("Bollo auf elektronische Rechnungen je Quartal; Monate ohne Zahlungen und falsche Eingaben", async () => {
    const db = await getDb();
    await db.insert(invoices).values({
      type: "invoice",
      series: "FT",
      year: 2026,
      number: 1,
      fullNumber: "FT 2026/000001",
      issuedAt: new Date("2026-02-15T10:00:00Z"),
      customer: { name: "Cliente" } as never,
      seller: {},
      lines: [],
      netCents: 10_000,
      taxCents: 0,
      bolloCents: 200,
      totalCents: 10_200,
      taxRegime: "forfettario",
      taxCountry: "IT",
      taxTreatment: "forfettario_no_vat",
      fatturapaXml: "<FatturaElettronica/>",
    });
    const may = await prepareF24("2026-05", ownerId);
    expect(may.lines.find((l) => l.taxCode === "2521")).toMatchObject({ debitCents: 200, referenceYear: "2026" });

    await expect(prepareF24("2026-01", ownerId)).rejects.toMatchObject({ code: "invalid_period" });
    await expect(prepareF24("2026-13", ownerId)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(approveF24("kein-uuid", actor())).rejects.toMatchObject({ code: "f24_draft_not_found" });
  });
});

describe("Regressionen F24", () => {
  it("C13: Ueberzahlung des Saldos wird als Guthaben (Compensazione) gefuehrt statt verworfen", async () => {
    // Steuer 2026 (Testwerte): Umsatz 10.000 EUR x 40 % x 15 % = 600 EUR; gezahlte Acconti 2026: 2 x 1.020 EUR.
    await recordLedgerEntry({ date: new Date("2026-03-10T10:00:00Z"), type: "sale", description: "Verkaeufe 2026", amountCents: 1_000_000, vatCents: 0, dedupeKey: "tc:sale:2026" });
    expect((await estimateTaxReserve(2026)).amountCents).toBe(60_000);
    const nov = (await listF24Drafts()).find((d) => d.period === "2026-11");
    if (!nov) throw new Error("Entwurf November fehlt");
    await approveF24(nov.id, actor());
    await markF24PaidExternally(nov.id, { paidAt: "2026-11-30" }, actor());

    const june = await prepareF24("2027-06", ownerId);
    // Saldo 2026: 600 - 2.040 = -1.440 EUR Guthaben.
    expect(june.lines.find((l) => l.taxCode === "1792")).toMatchObject({ referenceYear: "2026", debitCents: 0, creditCents: 144_000 });
    expect(june.lines.find((l) => l.taxCode === "1790")).toMatchObject({ referenceYear: "2027", debitCents: 30_000 });
    // Verrechnet: 300 - 1.440 < 0 -> nichts zu zahlen, Restguthaben ausgewiesen.
    expect(june.totalCents).toBe(0);
    const notes = (await getF24Draft(june.draftId))?.notes ?? "";
    expect(notes).toContain("compensazione_confirm_commercialista");
    expect(notes).toContain("credit_remaining:114000");
  });

  it("C5: Vortrag des IVA-Guthabens (rein)", () => {
    expect(liquidateVat([-80_000, 100_000])).toEqual({ dueCents: 20_000, carriedCreditCents: 0, usedCreditCents: 80_000 });
    expect(liquidateVat([-80_000, 30_000, 100_000])).toEqual({ dueCents: 50_000, carriedCreditCents: 0, usedCreditCents: 50_000 });
    expect(liquidateVat([100_000, -30_000])).toEqual({ dueCents: 0, carriedCreditCents: 30_000, usedCreditCents: 0 });
  });

  it("C5: IVA-Guthaben aus Q1 wird auf Q2 vorgetragen (trimestrale, 1 % nur auf den Nettobetrag)", async () => {
    await updateSettings({ tax: { regime: "ordinario" } });
    await updateTaxCenterGeneral({ ivaPeriodicity: "quarterly" });
    // Q1 2027: Vorsteuer 800 EUR (Guthaben), Q2 2027: IVA a debito 1.000 EUR.
    await recordLedgerEntry({ date: new Date("2027-02-10T10:00:00Z"), type: "expense", description: "Einkauf Q1", amountCents: -480_000, vatCents: -80_000, dedupeKey: "tc:iva:q1" });
    await recordLedgerEntry({
      date: new Date("2027-05-10T10:00:00Z"),
      type: "sale",
      description: "Verkauf Q2",
      amountCents: 554_545,
      vatCents: 100_000,
      vatRateBp: 2200,
      taxTreatment: "domestic",
      country: "IT",
      dedupeKey: "tc:iva:q2",
    });
    const may = await prepareF24("2027-05", ownerId);
    expect(may.lines.some((l) => l.taxCode === "6031")).toBe(false);
    expect((await getF24Draft(may.draftId))?.notes).toContain("iva_credit_carried:80000");

    const aug = await prepareF24("2027-08", ownerId);
    // 1.000 - 800 = 200 EUR + 1 % = 202 EUR
    expect(aug.lines.find((l) => l.taxCode === "6032")).toMatchObject({ referenceYear: "2027", debitCents: 20_200 });
    expect((await getF24Draft(aug.draftId))?.notes).toContain("iva_credit_used:80000");
  });

  it("C5: monatlich wird das Guthaben des Vormonats verrechnet", async () => {
    await updateTaxCenterGeneral({ ivaPeriodicity: "monthly" });
    await recordLedgerEntry({ date: new Date("2028-01-10T10:00:00Z"), type: "expense", description: "Einkauf Jan", amountCents: -480_000, vatCents: -80_000, dedupeKey: "tc:iva:m1" });
    await recordLedgerEntry({
      date: new Date("2028-02-10T10:00:00Z"),
      type: "sale",
      description: "Verkauf Feb",
      amountCents: 554_545,
      vatCents: 100_000,
      vatRateBp: 2200,
      taxTreatment: "domestic",
      country: "IT",
      dedupeKey: "tc:iva:m2",
    });
    const march = await prepareF24("2028-03", ownerId);
    expect(march.lines.find((l) => l.taxCode === "6002")).toMatchObject({ referenceYear: "2028", debitCents: 20_000 });
    await updateTaxCenterGeneral({ ivaPeriodicity: null });
    await updateSettings({ tax: { regime: "forfettario" } });
  });
});
