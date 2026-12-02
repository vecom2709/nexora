import { eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { auditLog, expenseRevisions, ledgerEntries, purchaseOrders, suppliers, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { readXlsx } from "@/components/admin/finance/xlsx";
import { updateSettings } from "@/server/settings";
import {
  DASHBOARD_METRICS,
  createCorrectionEntry,
  createExpense,
  dashboardCsv,
  dashboardPdf,
  dashboardXlsx,
  deleteExpense,
  expenseGroupOf,
  getFinanceDashboard,
  getLedgerEntry,
  isDateLocked,
  listAccountingPeriods,
  listExpenseRevisions,
  listLedgerEntries,
  lockAccountingPeriod,
  recordLedgerEntry,
  reverseLedgerEntry,
  unlockAccountingPeriod,
  updateExpense,
  type DashboardExportLabels,
} from "./index";
import { bucketsInRange, isoWeekKey } from "./dashboard";
import { seedOrder } from "./test-helpers";

let ownerId = "";
const actor = () => ({ id: ownerId, email: "owner@example.com", ip: null });

beforeAll(async () => {
  await createTestDb();
  const db = await getDb();
  const [owner] = await db.insert(users).values({ email: "owner@example.com", name: "Owner", role: "owner" }).returning({ id: users.id });
  ownerId = owner?.id ?? "";
  await updateSettings({ tax: { regime: "ordinario" } });
});

afterAll(async () => {
  await closeDb();
});

describe("Periodenabschluss", () => {
  it("sperrt Monate zentral in recordLedgerEntry, bleibt idempotent und protokolliert Entsperren", async () => {
    const entry = { date: new Date("2025-03-10T10:00:00Z"), type: "stripe_fee" as const, description: "Gebuehr", amountCents: -100, dedupeKey: "p:fee:1" };
    await recordLedgerEntry(entry);
    await lockAccountingPeriod({ year: 2025, month: 3, note: "Monatsabschluss" }, actor());
    expect(await isDateLocked("2025-03-31")).toBe(true);
    expect(await isDateLocked("2025-04-01")).toBe(false);

    // Wiederholung mit vorhandenem dedupeKey: kein Fehler (Idempotenz geht vor).
    await expect(recordLedgerEntry(entry)).resolves.toBeUndefined();
    // Neue Buchung im gesperrten Monat: abgelehnt.
    await expect(recordLedgerEntry({ ...entry, dedupeKey: "p:fee:2" })).rejects.toMatchObject({ code: "period_locked" });
    // Ausgaben: weder anlegen noch aendern.
    await expect(createExpense({ date: "2025-03-15", vendor: "X", description: "Y", category: "Z", netCents: 100 })).rejects.toMatchObject({ code: "period_locked" });

    // Doppeltes Sperren aendert nichts.
    await lockAccountingPeriod({ year: 2025, month: 3 }, actor());
    const periods = await listAccountingPeriods(2025);
    expect(periods).toHaveLength(12);
    expect(periods[2]).toMatchObject({ period: "2025-03", locked: true, note: "Monatsabschluss", lockedBy: ownerId });
    expect(periods[3]?.locked).toBe(false);

    await expect(unlockAccountingPeriod({ year: 2025, month: 3, reason: "kurz" }, actor())).rejects.toMatchObject({ code: "invalid_input" });
    await unlockAccountingPeriod({ year: 2025, month: 3, reason: "Nachbuchung Stripe-Gebuehr" }, actor());
    await expect(unlockAccountingPeriod({ year: 2025, month: 3, reason: "Nochmals entsperren" }, actor())).rejects.toMatchObject({ code: "invalid_transition" });
    await recordLedgerEntry({ ...entry, dedupeKey: "p:fee:2" });

    const db = await getDb();
    const audits = await db.select().from(auditLog).where(eq(auditLog.entity, "accounting_period"));
    expect(audits.map((a) => a.action).sort()).toEqual(["accounting.period.locked", "accounting.period.unlocked"]);
    expect(audits.find((a) => a.action === "accounting.period.unlocked")?.data).toMatchObject({ reason: "Nachbuchung Stripe-Gebuehr" });
  });
});

describe("Unveraenderliches Journal", () => {
  it("storniert per Gegenbuchung, genau einmal, und nie ein Storno", async () => {
    await recordLedgerEntry({ date: new Date("2025-05-05T10:00:00Z"), type: "other", description: "Bankspesen", amountCents: -500, vatCents: 0, dedupeKey: "j:other:1" });
    const db = await getDb();
    const [original] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "j:other:1"));
    if (!original) throw new Error("fehlt");

    await expect(reverseLedgerEntry({ entryId: original.id, reason: "zu" }, actor())).rejects.toMatchObject({ code: "invalid_input" });
    const { reversalId } = await reverseLedgerEntry({ entryId: original.id, reason: "Doppelt erfasst" }, actor());
    const reversal = await getLedgerEntry(reversalId);
    expect(reversal).toMatchObject({ amountCents: 500, date: "2025-05-05", type: "other", reversesId: original.id });
    expect(reversal?.description).toContain("Doppelt erfasst");
    expect((await getLedgerEntry(original.id))?.reversedById).toBe(reversalId);
    // Original unveraendert.
    expect((await getLedgerEntry(original.id))?.amountCents).toBe(-500);

    await expect(reverseLedgerEntry({ entryId: original.id, reason: "Nochmal storno" }, actor())).rejects.toMatchObject({ code: "conflict" });
    await expect(reverseLedgerEntry({ entryId: reversalId, reason: "Storno vom Storno" }, actor())).rejects.toMatchObject({ code: "conflict" });
    await expect(reverseLedgerEntry({ entryId: "00000000-0000-4000-8000-000000000000", reason: "Gibt es nicht" }, actor())).rejects.toMatchObject({ code: "not_found" });

    // Storno in gesperrte Periode nicht moeglich, mit Datum in offener Periode schon.
    await recordLedgerEntry({ date: new Date("2025-06-05T10:00:00Z"), type: "other", description: "Porto", amountCents: -250, dedupeKey: "j:other:2" });
    const [second] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "j:other:2"));
    await lockAccountingPeriod({ year: 2025, month: 6 }, actor());
    await expect(reverseLedgerEntry({ entryId: second?.id ?? "", reason: "Falsch gebucht" }, actor())).rejects.toMatchObject({ code: "period_locked" });
    const late = await reverseLedgerEntry({ entryId: second?.id ?? "", reason: "Falsch gebucht", date: "2025-07-01" }, actor());
    expect((await getLedgerEntry(late.reversalId))?.date).toBe("2025-07-01");

    const list = await listLedgerEntries({ from: "2025-05-01", to: "2025-07-31", types: ["other"] });
    expect(list.total).toBe(4);
    expect(list.sumCents).toBe(0);
    expect(list.items[0]?.reversesId).toBe(second?.id);
  });

  it("Korrekturbuchung mit Pflicht-Begruendung und geprueften Belegverweisen", async () => {
    const expense = await createExpense({ date: "2025-08-02", vendor: "Hoster", description: "VPS", category: "Software und Hosting", netCents: 1000, vatCents: 220 });
    const { entryId } = await createCorrectionEntry(
      { date: "2025-08-03", type: "other", description: "Rueckbelastung Bank", amountCents: -120, vatCents: 0, reason: "Bankauszug August", expenseId: expense.id },
      actor(),
    );
    const entry = await getLedgerEntry(entryId);
    expect(entry).toMatchObject({ manual: true, expenseId: expense.id, amountCents: -120 });
    await expect(
      createCorrectionEntry({ date: "2025-08-03", type: "other", description: "Test", amountCents: -1, reason: "Begruendung", invoiceId: "00000000-0000-4000-8000-000000000000" }, actor()),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(createCorrectionEntry({ date: "2025-08-03", type: "other", description: "Test", amountCents: -100, vatCents: 50, reason: "Begruendung" }, actor())).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(createCorrectionEntry({ date: "2025-08-03", type: "other", description: "Test", amountCents: -100, reason: "" }, actor())).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("Ausgaben: Aenderungshistorie", () => {
  it("schreibt Revisionen mit Begruendung und sperrt Aenderungen in gesperrten Monaten", async () => {
    const expense = await createExpense({ date: "2025-09-10", vendor: "Agentur", description: "Anzeigen", category: "Werbung und Marketing", netCents: 10000, vatCents: 2200, createdBy: ownerId });
    await updateExpense(expense.id, { category: "Marketing online" }, { reason: "Kategorie praezisiert", actorId: ownerId });
    await updateExpense(expense.id, { netCents: 8000, vatCents: 1760 }, { reason: "Gutschrift des Lieferanten", actorId: ownerId });
    // Unveraenderte Werte: keine neue Revision.
    await updateExpense(expense.id, { netCents: 8000 }, { reason: "Keine Aenderung", actorId: ownerId });

    const revisions = await listExpenseRevisions(expense.id);
    expect(revisions.map((r) => r.action)).toEqual(["update", "update", "create"]);
    expect(revisions[0]).toMatchObject({ reason: "Gutschrift des Lieferanten", changedBy: ownerId });
    expect(revisions[0]?.before).toMatchObject({ totalCents: 12200 });
    expect(revisions[0]?.after).toMatchObject({ totalCents: 9760 });

    const db = await getDb();
    const entries = await db.select().from(ledgerEntries).where(eq(ledgerEntries.expenseId, expense.id));
    // Nur die Betragsaenderung erzeugt Storno + Neubuchung; die Kategorieaenderung nicht.
    expect(entries).toHaveLength(3);
    expect(entries.reduce((s, e) => s + e.amountCents, 0)).toBe(-9760);

    await lockAccountingPeriod({ year: 2025, month: 9 }, actor());
    await expect(updateExpense(expense.id, { netCents: 1 }, { reason: "Nachtraeglich", actorId: ownerId })).rejects.toMatchObject({ code: "period_locked" });
    await expect(deleteExpense(expense.id, { reason: "Nachtraeglich", actorId: ownerId })).rejects.toMatchObject({ code: "period_locked" });
    // Verschieben in einen gesperrten Monat ebenfalls nicht.
    const other = await createExpense({ date: "2025-10-01", vendor: "B", description: "C", category: "D", netCents: 100 });
    await expect(updateExpense(other.id, { date: "2025-09-30" }, { reason: "Datum korrigiert", actorId: ownerId })).rejects.toMatchObject({ code: "period_locked" });

    await deleteExpense(other.id, { reason: "Fehlerfassung", actorId: ownerId });
    const history = await db.select().from(expenseRevisions).where(eq(expenseRevisions.expenseId, other.id));
    expect(history.map((h) => h.action).sort()).toEqual(["create", "delete"]);
  });
});

describe("Finanzdashboard", () => {
  it("ordnet Kategorien zu und bildet Zeitabschnitte", () => {
    expect(expenseGroupOf("Werbung und Marketing")).toBe("advertising");
    expect(expenseGroupOf("Pubblicità Meta")).toBe("advertising");
    expect(expenseGroupOf("Software und Hosting")).toBe("software_hosting");
    expect(expenseGroupOf("Versicherungen")).toBe("other");
    expect(expenseGroupOf(null)).toBe("other");
    expect(isoWeekKey("2026-01-01")).toBe("2026-W01");
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(bucketsInRange("2026-01-30", "2026-03-02", "month")).toEqual([
      { key: "2026-01", from: "2026-01-30", to: "2026-01-31" },
      { key: "2026-02", from: "2026-02-01", to: "2026-02-28" },
      { key: "2026-03", from: "2026-03-01", to: "2026-03-02" },
    ]);
    expect(() => bucketsInRange("2020-01-01", "2026-01-01", "day")).toThrow();
  });

  it("rechnet Umsatz, Kosten, Deckungsbeitrag, Ergebnis und offene Verbindlichkeiten aus dem Journal", async () => {
    await updateSettings({ tax: { regime: "forfettario", forfettarioCoefficientBp: 4000, forfettarioSubstituteTaxBp: 500 }, reserves: { taxReserveBp: 0 } });
    const day = "2026-02-10";
    const at = new Date(`${day}T10:00:00Z`);
    const order = await seedOrder({ treatment: "forfettario_no_vat", regime: "forfettario", items: [{ qty: 1, net: 10000, vat: 0, rate: 0 }] });
    await recordLedgerEntry({ date: at, type: "sale", description: "Verkauf", amountCents: 10000, vatCents: 0, orderId: order.orderId, dedupeKey: "d:sale" });
    await recordLedgerEntry({ date: at, type: "refund", description: "Erstattung", amountCents: -2000, vatCents: 0, dedupeKey: "d:refund" });
    await recordLedgerEntry({ date: at, type: "supplier_cost", description: "PO", amountCents: -3000, dedupeKey: "d:po" });
    await recordLedgerEntry({ date: at, type: "stripe_fee", description: "Fee", amountCents: -200, dedupeKey: "d:fee" });
    await createExpense({ date: day, vendor: "Meta", description: "Ads", category: "Werbung und Marketing", netCents: 500 });
    await createExpense({ date: "2026-02-11", vendor: "Host", description: "Server", category: "Software und Hosting", netCents: 300, vatCents: 66 });
    await createExpense({ date: "2026-02-12", vendor: "Versicherung", description: "Police", category: "Versicherungen", netCents: 100 });

    const db = await getDb();
    const [supplier] = await db.insert(suppliers).values({ name: "Lieferant", code: "L1" }).returning({ id: suppliers.id });
    await db.insert(purchaseOrders).values([
      { number: "PO-T-1", supplierId: supplier?.id ?? "", orderId: order.orderId, status: "sent", costCents: 3000, shippingCostCents: 500 },
    ]);

    const d = await getFinanceDashboard({ from: "2026-02-01", to: "2026-02-28", granularity: "week" });
    expect(d.totals).toMatchObject({
      grossSalesCents: 10000,
      refundsCents: 2000,
      grossRevenueCents: 8000,
      netRevenueCents: 8000,
      outputVatCents: 0,
      purchaseCostCents: 3000,
      stripeFeeCents: 200,
      advertisingCents: 500,
      // forfettario: Kosten brutto (IVA nicht abziehbar)
      softwareHostingCents: 366,
      otherExpensesCents: 100,
      contributionMarginCents: 4800,
      operatingResultCents: 3834,
    });
    expect(d.buckets.map((b) => b.key)).toEqual(["2026-W05", "2026-W06", "2026-W07", "2026-W08", "2026-W09"]);
    expect(d.buckets.find((b) => b.key === "2026-W07")?.netRevenueCents).toBe(8000);
    expect(d.openLiabilities).toMatchObject({ cents: 3500, count: 1 });
    // 8000 x 40 % x 5 %
    expect(d.taxReserve).toMatchObject({ estimate: true, cents: 160, basis: "forfettario_estimate" });
    expect(d.expenseCategories[0]).toMatchObject({ category: "Werbung und Marketing", group: "advertising", cents: 500 });

    await updateSettings({ reserves: { taxReserveBp: 2000 } });
    expect((await getFinanceDashboard({ from: "2026-02-01", to: "2026-02-28", granularity: "month" })).taxReserve).toMatchObject({ cents: 1600, basis: "configured_rate" });
    await updateSettings({ tax: { regime: "ordinario" }, reserves: { taxReserveBp: 0 } });
    const ordinario = await getFinanceDashboard({ from: "2026-02-01", to: "2026-02-28", granularity: "year" });
    expect(ordinario.taxReserve.cents).toBeNull();
    expect(ordinario.unknown).toContain("taxReserve");
    // ordinario: Kosten netto
    expect(ordinario.totals.softwareHostingCents).toBe(300);
    await expect(getFinanceDashboard({ from: "2026-03-01", to: "2026-02-01", granularity: "day" })).rejects.toMatchObject({ code: "invalid_period" });
  });

  it("exportiert CSV, Excel (wieder einlesbar) und PDF", async () => {
    const d = await getFinanceDashboard({ from: "2026-02-01", to: "2026-02-28", granularity: "month" });
    const labels: DashboardExportLabels = {
      title: "Finanzen",
      period: "Zeitraum",
      total: "Summe",
      metric: Object.fromEntries(DASHBOARD_METRICS.map((m) => [m, `K ${m}`])) as DashboardExportLabels["metric"],
      openLiabilities: "Offene Lieferantenbestellungen",
      taxReserve: "Steuerruecklage (Schaetzung)",
      unknown: "unbekannt",
      estimateNote: "Schaetzung",
      disclaimer: "Keine verbindliche Steuerberechnung",
      generatedAt: "Erstellt",
      regime: "Regime: ordinario",
      lockedPeriods: "Gesperrt",
    };
    const csv = dashboardCsv(d, labels);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]?.split(";")[0]).toBe("Zeitraum");
    expect(lines[1]?.split(";")[0]).toBe("2026-02");
    expect(lines[2]?.startsWith("Summe;100,00;20,00;80,00")).toBe(true);

    const bytes = dashboardXlsx(d, labels, { sheet: "Kategorien", category: "Kategorie", amount: "Betrag", none: "unbekannt" });
    const sheets = readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(["Finanzen", "Kategorien"]);
    const main = sheets[0]?.cells ?? {};
    expect(main.A4).toEqual({ type: "text", value: "Zeitraum" });
    expect(main.A5).toEqual({ type: "text", value: "2026-02" });
    expect(main.B5).toEqual({ type: "number", value: "100.00" });
    expect(main.C5).toEqual({ type: "number", value: "20.00" });
    expect(main.A6).toEqual({ type: "text", value: "Summe" });
    expect(sheets[1]?.cells.A2?.value).toBe("Werbung und Marketing");
    expect(sheets[1]?.cells.B2).toEqual({ type: "number", value: "5.00" });

    const pdf = await dashboardPdf(d, labels, new Date("2026-03-01T10:00:00Z"));
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    const loaded = await PDFDocument.load(pdf);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(loaded.getTitle()).toBe("Finanzen 2026-02-01 - 2026-02-28");
  });
});

describe("Revisionssicherheit auf Datenbankebene (reversal_of_id, Trigger)", () => {
  it("Storno setzt reversal_of_id und correction_reason, Korrektur die Begruendung", async () => {
    await recordLedgerEntry({ date: new Date("2024-02-05T10:00:00Z"), type: "other", description: "Kontofuehrung", amountCents: -300, dedupeKey: "rs:other:1" });
    const db = await getDb();
    const [original] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "rs:other:1"));
    if (!original) throw new Error("fehlt");
    const { reversalId } = await reverseLedgerEntry({ entryId: original.id, reason: "Falsches Konto" }, actor());
    const [reversal] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.id, reversalId));
    expect(reversal).toMatchObject({ reversalOfId: original.id, correctionReason: "Falsches Konto", amountCents: 300 });

    const { entryId } = await createCorrectionEntry({ date: "2024-02-06", type: "other", description: "Zinsen", amountCents: 50, reason: "Nachtrag Zinsen" }, actor());
    const [correction] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.id, entryId));
    expect(correction).toMatchObject({ correctionReason: "Nachtrag Zinsen", reversalOfId: null });

    // Unique: ein zweites Storno derselben Buchung scheitert auch direkt in der Datenbank.
    await expect(
      db.insert(ledgerEntries).values({ date: "2024-02-07", type: "other", description: "x", amountCents: 300, dedupeKey: "rs:dup", reversalOfId: original.id }),
    ).rejects.toThrow();
  });

  it("Altbestand ohne reversal_of_id (nur dedupeKey) bleibt als Storno lesbar", async () => {
    await recordLedgerEntry({ date: new Date("2024-03-05T10:00:00Z"), type: "other", description: "Alt", amountCents: -700, dedupeKey: "rs:legacy:1" });
    const db = await getDb();
    const [original] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "rs:legacy:1"));
    if (!original) throw new Error("fehlt");
    const [legacy] = await db
      .insert(ledgerEntries)
      .values({ date: "2024-03-05", type: "other", description: "Storno: Alt", amountCents: 700, dedupeKey: `reversal:${original.id}` })
      .returning();
    if (!legacy) throw new Error("fehlt");
    expect(legacy.reversalOfId).toBeNull();
    expect((await getLedgerEntry(original.id))?.reversedById).toBe(legacy.id);
    expect((await getLedgerEntry(legacy.id))?.reversesId).toBe(original.id);
    const list = await listLedgerEntries({ from: "2024-03-01", to: "2024-03-31" });
    expect(list.items.find((i) => i.id === original.id)?.reversedById).toBe(legacy.id);
    await expect(reverseLedgerEntry({ entryId: original.id, reason: "Nochmals storno" }, actor())).rejects.toMatchObject({ code: "conflict" });
    await expect(reverseLedgerEntry({ entryId: legacy.id, reason: "Storno vom Storno" }, actor())).rejects.toMatchObject({ code: "conflict" });
  });

  it("Trigger verbietet UPDATE, DELETE und TRUNCATE auf ledger_entries", async () => {
    await recordLedgerEntry({ date: new Date("2024-04-05T10:00:00Z"), type: "other", description: "Fest", amountCents: -100, dedupeKey: "rs:trigger:1" });
    const db = await getDb();
    const rejection = async (query: PromiseLike<unknown>): Promise<string> => {
      try {
        await query;
      } catch (error) {
        const cause = (error as { cause?: unknown }).cause;
        return `${String(error)} ${cause instanceof Error ? cause.message : ""}`;
      }
      throw new Error("Abfrage wurde nicht abgelehnt");
    };
    expect(await rejection(db.update(ledgerEntries).set({ amountCents: -1 }).where(eq(ledgerEntries.dedupeKey, "rs:trigger:1")))).toMatch(/unveraenderlich: UPDATE/);
    expect(await rejection(db.delete(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "rs:trigger:1")))).toMatch(/unveraenderlich: DELETE/);
    expect(await rejection(db.execute(sql`truncate table ledger_entries`))).toMatch(/unveraenderlich: TRUNCATE/);
    const [row] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, "rs:trigger:1"));
    expect(row?.amountCents).toBe(-100);
  });
});
