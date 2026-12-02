import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { accountingPeriods, invoices, ledgerEntries, orders, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { updateSettings } from "@/server/settings";
import {
  createCorrectionEntry,
  createExpense,
  deleteExpense,
  getFinanceDashboard,
  getLedgerEntry,
  getProfitAndLoss,
  getVatSummary,
  issueDocumentForOrder,
  ledgerDateInOpenPeriod,
  lockAccountingPeriod,
  recordLedgerEntry,
  updateExpense,
} from "./index";
import { applyRow, emptyFigures } from "./dashboard";
import { completeCompanyProfile, ledgerForOrder, seedOrder } from "./test-helpers";

/** Regressionstests zu den Pruefbefunden C7, C8, C10 und C14 (Buchhaltung). */

let ownerId = "";
const actor = () => ({ id: ownerId, email: "owner@example.com", ip: null });

beforeAll(async () => {
  await createTestDb();
  const db = await getDb();
  const [owner] = await db.insert(users).values({ email: "owner@example.com", name: "Owner", role: "owner" }).returning({ id: users.id });
  ownerId = owner?.id ?? "";
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await closeDb();
});

describe("C7: auslaendische Vorsteuer bleibt Kosten (regime ordinario)", () => {
  it("GuV und Dashboard ziehen nur italienische Vorsteuer ab", async () => {
    await updateSettings({ tax: { regime: "ordinario" }, reserves: { taxReserveBp: 0 } });
    await createExpense({ date: "2024-05-10", vendor: "Hosting GmbH", description: "Server", category: "Software und Hosting", netCents: 10000, vatCents: 1900, vendorCountry: "DE" });
    await createExpense({ date: "2024-05-11", vendor: "Hosting SRL", description: "Server", category: "Software und Hosting", netCents: 10000, vatCents: 2200, vendorCountry: "IT" });

    const range = [new Date("2024-05-01T12:00:00Z"), new Date("2024-05-31T12:00:00Z")] as const;
    const vat = await getVatSummary(...range);
    expect(vat.creditCents).toBe(2200);
    expect(vat.foreignVatCents).toBe(1900);

    const pnl = await getProfitAndLoss(...range);
    // DE: 119 brutto (USt nicht abziehbar), IT: 100 netto.
    expect(pnl.otherExpenseCents).toBe(11900 + 10000);
    expect(pnl.resultCents).toBe(-21900);

    const dashboard = await getFinanceDashboard({ from: "2024-05-01", to: "2024-05-31", granularity: "month" });
    expect(dashboard.totals.softwareHostingCents).toBe(21900);
    expect(dashboard.expenseCategories[0]).toMatchObject({ category: "Software und Hosting", cents: 21900 });

    const f = emptyFigures();
    applyRow(f, { date: "2024-05-10", type: "supplier_cost", amountCents: -1190, vatCents: -190, country: "DE", category: null, expenseId: null }, true);
    applyRow(f, { date: "2024-05-10", type: "supplier_cost", amountCents: -1220, vatCents: -220, country: null, category: null, expenseId: null }, true);
    expect(f.purchaseCostCents).toBe(1190 + 1000);
  });
});

describe("C8: Aenderung einer Ausgabe laesst verknuepfte Korrekturbuchungen stehen", () => {
  it("storniert nur die eigenen Buchungen der Ausgabe", async () => {
    const expense = await createExpense({ date: "2024-06-10", vendor: "Bank", description: "Kontofuehrung", category: "Bank", netCents: 1000 });
    const { entryId } = await createCorrectionEntry(
      { date: "2024-06-03", type: "other", description: "Bankgebuehr zur Ausgabe", amountCents: -500, reason: "Bankauszug Juni", expenseId: expense.id },
      actor(),
    );

    await updateExpense(expense.id, { description: "Kontofuehrung Juni" }, { reason: "Beschreibung praezisiert", actorId: ownerId });
    expect((await getLedgerEntry(entryId))?.reversedById).toBeNull();

    const db = await getDb();
    const linked = await db.select().from(ledgerEntries).where(eq(ledgerEntries.expenseId, expense.id));
    // Ausgabe 1000 (gebucht, storniert, neu gebucht) + unveraenderte Korrektur 500.
    expect(linked.reduce((s, e) => s + e.amountCents, 0)).toBe(-1500);

    // Liegt nur die Korrektur in einem gesperrten Monat, bleibt die Ausgabe aenderbar.
    const other = await createExpense({ date: "2024-08-10", vendor: "Bank", description: "Spesen", category: "Bank", netCents: 300 });
    await createCorrectionEntry({ date: "2024-07-15", type: "other", description: "Rueckbuchung", amountCents: -100, reason: "Bankauszug Juli", expenseId: other.id }, actor());
    await lockAccountingPeriod({ year: 2024, month: 7 }, actor());
    await expect(updateExpense(other.id, { description: "Spesen August" }, { reason: "Beschreibung praezisiert", actorId: ownerId })).resolves.toMatchObject({
      description: "Spesen August",
    });

    // Loeschen storniert ebenfalls nur die eigene Buchung; die Korrektur bleibt aktiv.
    await deleteExpense(expense.id, { reason: "Doppelt erfasst", actorId: ownerId });
    expect((await getLedgerEntry(entryId))?.reversedById).toBeNull();
    const after = await db.select().from(ledgerEntries).where(eq(ledgerEntries.expenseId, expense.id));
    expect(after.reduce((s, e) => s + e.amountCents, 0)).toBe(-500);
  });
});

describe("C10: Periodensperre gegen nebenlaeufige Buchungen", () => {
  it("haelt die Periodenzeile beim Buchen bis zum Commit mit FOR SHARE", async () => {
    const db = await getDb();
    await db.insert(accountingPeriods).values({ year: 2024, month: 9 });
    const result = await db.transaction(async (tx) => {
      await recordLedgerEntry({ date: new Date("2024-09-10T10:00:00Z"), type: "other", description: "Spesen", amountCents: -100, dedupeKey: "c10:share" }, tx);
      const res = await tx.execute(
        sql`select xmax::text as locker, (txid_current() % 4294967296)::text as me from accounting_periods where year = 2024 and month = 9`,
      );
      const [row] = (res as unknown as { rows: { locker: string; me: string }[] }).rows;
      return row;
    });
    // Die Zeile ist von der buchenden Transaktion gesperrt; lockAccountingPeriod (FOR UPDATE) muesste warten.
    expect(result?.locker).toBe(result?.me);
  });

  it("legt die Periodenzeile beim Buchen an; Sperren danach funktioniert und greift", async () => {
    const db = await getDb();
    await recordLedgerEntry({ date: new Date("2024-10-10T10:00:00Z"), type: "other", description: "Porto", amountCents: -200, dedupeKey: "c10:row" });
    const rows = await db.select().from(accountingPeriods).where(and(eq(accountingPeriods.year, 2024), eq(accountingPeriods.month, 10)));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.lockedAt).toBeNull();
    await lockAccountingPeriod({ year: 2024, month: 10 }, actor());
    await expect(
      recordLedgerEntry({ date: new Date("2024-10-11T10:00:00Z"), type: "other", description: "Porto", amountCents: -200, dedupeKey: "c10:row:2" }),
    ).rejects.toMatchObject({ code: "period_locked" });
  });
});

describe("C9: Buchungsdatum in offener Periode", () => {
  it("weicht bei gesperrtem Monat auf heute aus und nennt das Originaldatum", async () => {
    await lockAccountingPeriod({ year: 2024, month: 11 }, actor());
    const now = new Date("2024-12-05T10:00:00Z");
    expect(await ledgerDateInOpenPeriod(new Date("2024-11-30T22:50:00Z"), undefined, now)).toEqual({ date: now, shiftedFrom: "2024-11-30" });
    const open = new Date("2024-12-01T10:00:00Z");
    expect(await ledgerDateInOpenPeriod(open, undefined, now)).toEqual({ date: open, shiftedFrom: null });
  });
});

describe("C14: Verkauf wird zum Zahlungsdatum gebucht", () => {
  it("Zahlung am 31.12., Ausstellung am 01.01.: Buchung im alten Jahr, Belegnummer im neuen Jahr", async () => {
    await completeCompanyProfile("forfettario");
    const order = await seedOrder({ treatment: "forfettario_no_vat", regime: "forfettario", items: [{ qty: 1, net: 5000, vat: 0, rate: 0 }] });
    const db = await getDb();
    // 31.12.2025 23:55 in Rom.
    await db.update(orders).set({ paidAt: new Date("2025-12-31T22:55:00Z") }).where(eq(orders.id, order.orderId));

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T09:00:00Z"));
    const { invoiceId } = await issueDocumentForOrder(order.orderId);
    vi.useRealTimers();

    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(invoice?.year).toBe(2026);
    const sales = (await ledgerForOrder(order.orderId)).filter((e) => e.type === "sale");
    expect(sales).toHaveLength(1);
    expect(sales[0]?.date).toBe("2025-12-31");
  });

  it("gesperrter Zahlungsmonat: Ausstellung scheitert mit period_locked statt still zu verschieben", async () => {
    const order = await seedOrder({ treatment: "forfettario_no_vat", regime: "forfettario", items: [{ qty: 1, net: 3000, vat: 0, rate: 0 }] });
    const db = await getDb();
    await db.update(orders).set({ paidAt: new Date("2025-11-30T10:00:00Z") }).where(eq(orders.id, order.orderId));
    await lockAccountingPeriod({ year: 2025, month: 11 }, actor());
    await expect(issueDocumentForOrder(order.orderId)).rejects.toMatchObject({ code: "period_locked" });
    expect(await ledgerForOrder(order.orderId)).toHaveLength(0);
  });
});
