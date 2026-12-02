import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { bankImports, bankTransactions, controlEvents, payouts, users } from "@/db/schema";
import { closeDb, createTestDb } from "@/db/testing";
import { DomainError } from "@/server/contracts";
import { setControlDependenciesForTesting } from "@/server/control/deps";
import { getLatestBankBalance, importStatement, listBankTransactions, listUnmatchedPayouts, matchTransactionManually, reconcile, scorePayoutMatch, unmatchTransaction } from "./index";

let db: Awaited<ReturnType<typeof createTestDb>>;
let actorId: string;

beforeEach(async () => {
  db = await createTestDb();
  setControlDependenciesForTesting({ notify: null, pricing: null, taxCenter: null, ops: null });
  const [user] = await db.insert(users).values({ email: "buchhaltung@example.com", role: "accounting" }).returning();
  if (!user) throw new Error("Benutzer fehlt");
  actorId = user.id;
});

afterAll(async () => {
  setControlDependenciesForTesting(null);
  await closeDb();
});

const CSV = [
  "Data contabile;Data valuta;Descrizione;Importo;Saldo",
  "03/11/2026;03/11/2026;BONIFICO DA STRIPE PAYMENTS EUROPE;1.250,40;5.250,40",
  "05/11/2026;05/11/2026;Commissioni;-12,50;5.237,90",
  "05/11/2026;05/11/2026;Commissioni;-12,50;5.225,40",
].join("\n");

async function addPayout(id: string, amountCents: number, arrival: string, status = "paid", extra: { livemode?: boolean; currency?: string } = {}) {
  const [row] = await db
    .insert(payouts)
    .values({ stripePayoutId: id, amountCents, status, ...extra, arrivalDate: new Date(`${arrival}T12:00:00Z`), createdAtStripe: new Date(`${arrival}T08:00:00Z`) })
    .returning();
  if (!row) throw new Error("Auszahlung fehlt");
  return row;
}

describe("importStatement", () => {
  it("importiert CSV, erkennt Dubletten beim erneuten Import und merkt sich den Schlusssaldo", async () => {
    const first = await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    expect(first).toMatchObject({ rows: 3, inserted: 3, duplicates: 0 });
    const second = await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    expect(second).toMatchObject({ rows: 3, inserted: 0, duplicates: 3 });
    expect(await db.select().from(bankTransactions)).toHaveLength(3);
    const [imp] = await db.select().from(bankImports).where(eq(bankImports.id, second.importId));
    expect(imp).toMatchObject({ duplicates: 3, periodFrom: "2026-11-03", periodTo: "2026-11-05", importedBy: actorId });

    expect(imp).toMatchObject({ closingBalanceCents: 522540, closingBalanceDate: "2026-11-05" });

    const balance = await getLatestBankBalance();
    expect(balance?.balanceCents).toBe(522540);
    expect(balance?.date).toBe("2026-11-05");
  });

  it("Kontostand aus bank_imports, Rueckfall auf Ereignisse aelterer Importe ohne Schlusssaldo-Spalten", async () => {
    // Aelterer Import (vor der Migration): Saldo nur im Ereignisprotokoll.
    const [old] = await db
      .insert(bankImports)
      .values({ filename: "alt.csv", format: "csv", rows: 1, accountIban: "IT60X0542811101000000123456" })
      .returning();
    if (!old) throw new Error("Import fehlt");
    await db.insert(controlEvents).values({
      kind: "bank.statement_balance",
      message: "Schlusssaldo",
      data: { importId: old.id, balanceCents: 10000, date: "2026-10-31", iban: "IT60X0542811101000000123456" },
      entity: "bank_import",
      entityId: old.id,
    });
    expect(await getLatestBankBalance()).toMatchObject({ balanceCents: 10000, date: "2026-10-31" });

    // Neuer Import eines anderen Kontos: Spalten gesetzt; das zugehoerige Ereignis wird nicht doppelt gezaehlt.
    await importStatement({ filename: "novembre.csv", content: `IBAN;DE89370400440532013000\n${CSV}` }, "csv", { actorId });
    const balance = await getLatestBankBalance();
    expect(balance?.balanceCents).toBe(10000 + 522540);
    expect(balance?.accounts).toHaveLength(2);
    expect(balance?.date).toBe("2026-10-31");
  });

  it("CAMT.053 und Fehlerfaelle", async () => {
    const camt = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
      <Acct><Id><IBAN>DE89370400440532013000</IBAN></Id></Acct>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">100.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Dt><Dt>2026-11-30</Dt></Dt></Bal>
      <Ntry><Amt Ccy="EUR">20.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-29</Dt></BookgDt></Ntry>
    </Stmt></BkToCstmrStmt></Document>`;
    const result = await importStatement({ filename: "auszug.xml", content: camt }, "camt053", { actorId });
    expect(result).toMatchObject({ rows: 1, inserted: 1, closingBalance: { amountCents: -10000, date: "2026-11-30" } });

    await expect(importStatement({ filename: "x.csv", content: "Data;Importo\n" }, "csv", { actorId })).rejects.toMatchObject({ code: "bank_file_invalid" });
    await expect(importStatement({ filename: "x.ofx", content: "x" }, "ofx" as never, { actorId })).rejects.toMatchObject({ code: "bank_format_unsupported" });
    await expect(importStatement({ filename: "x.csv", content: CSV }, "csv", { actorId: "kein-uuid" })).rejects.toBeInstanceOf(DomainError);
  });

  it("gleicht beim Import automatisch mit einer Stripe-Auszahlung ab (Betrag + Datum + Referenz)", async () => {
    const payout = await addPayout("po_1ABC", 125040, "2026-11-02");
    const result = await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    expect(result.matched).toBe(1);
    const [p] = await db.select().from(payouts).where(eq(payouts.id, payout.id));
    expect(p?.bankTransactionId).not.toBeNull();
    const [t] = await db.select().from(bankTransactions).where(eq(bankTransactions.matchedPayoutId, payout.id));
    expect(t).toMatchObject({ amountCents: 125040, matchedKind: "payout", matchedBy: null });
    expect((await db.select().from(controlEvents).where(eq(controlEvents.kind, "bank.reconciled"))).length).toBe(1);
  });
});

describe("reconcile", () => {
  it("ausserhalb von 3 Werktagen oder bei anderem Betrag kein Abgleich", async () => {
    await addPayout("po_far", 125040, "2026-10-27"); // Di -> Gutschrift Di 03.11. = 5 Werktage
    await addPayout("po_amount", 125041, "2026-11-03");
    await importStatement({ filename: "a.csv", content: CSV }, "csv", { actorId });
    expect(await listUnmatchedPayouts()).toHaveLength(2);
  });

  it("mehrdeutige Kandidaten bleiben offen; die Referenz entscheidet", async () => {
    const csv = ["Data;Importo;Descrizione", "10/11/2026;500,00;Accredito A", "10/11/2026;500,00;Accredito B"].join("\n");
    await addPayout("po_amb", 50000, "2026-11-10");
    const r1 = await importStatement({ filename: "b.csv", content: csv }, "csv", { actorId });
    expect(r1.matched).toBe(0);

    const csv2 = ["Data;Importo;Descrizione", "17/11/2026;700,00;Accredito", "17/11/2026;700,00;STRIPE po_ref"].join("\n");
    const payout = await addPayout("po_ref", 70000, "2026-11-16");
    const r2 = await importStatement({ filename: "c.csv", content: csv2 }, "csv", { actorId });
    expect(r2.matched).toBe(1);
    const [t] = await db.select().from(bankTransactions).where(eq(bankTransactions.matchedPayoutId, payout.id));
    expect(t?.description).toBe("STRIPE po_ref");
    // Erneuter Abgleich ist idempotent.
    expect((await reconcile()).matched).toBe(0);
  });

  it("Bewertung beruecksichtigt Wochenenden (Fr -> Mi = 3 Werktage)", () => {
    const credit = { id: "x", bookingDate: "2026-11-11", valueDate: null, amountCents: 100, text: "" };
    expect(scorePayoutMatch({ stripePayoutId: "po_1", amountCents: 100, arrivalDay: "2026-11-06" }, credit)).not.toBeNull();
    expect(scorePayoutMatch({ stripePayoutId: "po_1", amountCents: 100, arrivalDay: "2026-11-05" }, credit)).toBeNull();
  });
});

describe("manueller Abgleich", () => {
  it("ordnet zu, verhindert Doppelzuordnung und hebt wieder auf", async () => {
    const payout = await addPayout("po_manual", 99999, "2026-09-01");
    await importStatement({ filename: "a.csv", content: CSV }, "csv", { actorId });
    const credits = await listBankTransactions({ direction: "credit", status: "unmatched" });
    const credit = credits.items[0];
    if (!credit) throw new Error("Gutschrift fehlt");
    await expect(matchTransactionManually({ bankTransactionId: credit.id, kind: "payout", payoutId: payout.id, actorId })).rejects.toMatchObject({ code: "conflict", details: { reason: "bank_amount_mismatch" } });
    await matchTransactionManually({ bankTransactionId: credit.id, kind: "payout", payoutId: payout.id, actorId, confirmAmountMismatch: true });
    const matched = await listBankTransactions({ status: "matched" });
    expect(matched.items[0]).toMatchObject({ id: credit.id, matchedKind: "payout", payoutStripeId: "po_manual", matchedBy: actorId });
    await expect(matchTransactionManually({ bankTransactionId: credit.id, kind: "other", actorId })).rejects.toMatchObject({ code: "conflict" });

    await unmatchTransaction({ bankTransactionId: credit.id, actorId });
    const [p] = await db.select().from(payouts).where(eq(payouts.id, payout.id));
    expect(p?.bankTransactionId).toBeNull();
    const debits = await listBankTransactions({ direction: "debit" });
    await matchTransactionManually({ bankTransactionId: debits.items[0]!.id, kind: "expense", actorId });
    await expect(matchTransactionManually({ bankTransactionId: debits.items[1]!.id, kind: "payout", payoutId: payout.id, actorId })).rejects.toMatchObject({ code: "conflict" });
    await expect(matchTransactionManually({ bankTransactionId: "00000000-0000-4000-8000-000000000000", kind: "other", actorId })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Regressionen", () => {
  const IBAN = "IT60X0542811101000000123456";
  const camt = (rows: string, closing: string) => `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
      <Acct><Id><IBAN>${IBAN}</IBAN></Id></Acct>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${closing}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-06</Dt></Dt></Bal>
      ${rows}
    </Stmt></BkToCstmrStmt></Document>`;

  it("C11: CSV ohne IBAN und spaeter CAMT desselben Kontos verdoppeln den Saldo nicht", async () => {
    await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    const result = await importStatement(
      { filename: "auszug.xml", content: camt(`<Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-06</Dt></BookgDt></Ntry>`, "5235.40") },
      "camt053",
      { actorId },
    );
    expect(result.accountIban).toBe(IBAN);
    const balance = await getLatestBankBalance();
    expect(balance?.accounts).toHaveLength(1);
    expect(balance?.balanceCents).toBe(523540);
    // Die alte CSV wurde dem Konto zugeordnet.
    expect((await db.select().from(bankImports)).every((i) => i.accountIban === IBAN)).toBe(true);

    // Danach: CSV ohne IBAN wird automatisch dem einzigen Konto zugeordnet.
    const again = await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    expect(again.accountIban).toBe(IBAN);
    expect(again.inserted).toBe(0);
    expect((await getLatestBankBalance())?.accounts).toHaveLength(1);
  });

  it("C11: Umsaetze aus einer CSV ohne IBAN werden beim spaeteren Import mit IBAN nicht doppelt importiert", async () => {
    await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    const withIban = await importStatement({ filename: "novembre-iban.csv", content: `IBAN;${IBAN}\n${CSV}` }, "csv", { actorId });
    expect(withIban).toMatchObject({ inserted: 0, duplicates: 3, accountIban: IBAN });
    expect(await db.select().from(bankTransactions)).toHaveLength(3);
    expect((await getLatestBankBalance())?.balanceCents).toBe(522540);
  });

  it("C11: ohne IBAN bei mehreren Konten ist die Kontoauswahl Pflicht; Salden ohne IBAN werden nicht addiert", async () => {
    await importStatement({ filename: "a.csv", content: `IBAN;${IBAN}\n${CSV}` }, "csv", { actorId });
    await importStatement({ filename: "b.csv", content: `IBAN;DE89370400440532013000\n${CSV}` }, "csv", { actorId });
    await expect(importStatement({ filename: "c.csv", content: CSV }, "csv", { actorId })).rejects.toMatchObject({ code: "invalid_input", details: { reason: "bank_account_required" } });
    const chosen = await importStatement({ filename: "c.csv", content: CSV }, "csv", { actorId, accountIban: IBAN });
    expect(chosen.accountIban).toBe(IBAN);
    await expect(importStatement({ filename: "d.csv", content: `IBAN;${IBAN}\n${CSV}` }, "csv", { actorId, accountIban: "DE89370400440532013000" })).rejects.toMatchObject({
      code: "invalid_input",
      details: { reason: "bank_account_mismatch" },
    });
    // Aelteres Ereignis ohne IBAN neben zwei Konten: verworfen statt addiert.
    await db.insert(controlEvents).values({ kind: "bank.statement_balance", message: "alt", data: { balanceCents: 999_999, date: "2026-12-01", iban: null } });
    const balance = await getLatestBankBalance();
    expect(balance?.balanceCents).toBe(2 * 522540);
    expect(balance?.warnings).toContain("unassigned_balance_ignored");
  });

  it("C12: automatischer Abgleich ignoriert Auszahlungen des anderen Stripe-Modus", async () => {
    const live = await addPayout("po_live", 125040, "2026-11-02", "paid", { livemode: true });
    const result = await importStatement({ filename: "novembre.csv", content: CSV }, "csv", { actorId });
    expect(result.matched).toBe(0);
    const [p] = await db.select().from(payouts).where(eq(payouts.id, live.id));
    expect(p?.bankTransactionId).toBeNull();
    expect((await listUnmatchedPayouts()).map((x) => x.id)).not.toContain(live.id);
  });

  it("C15: manueller Abgleich prueft Status, Waehrung, Modus und Betrag", async () => {
    await importStatement({ filename: "a.csv", content: CSV }, "csv", { actorId });
    const credit = (await listBankTransactions({ direction: "credit", status: "unmatched" })).items[0];
    if (!credit) throw new Error("Gutschrift fehlt");
    const failed = await addPayout("po_failed", 125040, "2026-09-02", "failed");
    const usd = await addPayout("po_usd", 125040, "2026-09-02", "paid", { currency: "usd" });
    const live = await addPayout("po_live2", 125040, "2026-09-02", "paid", { livemode: true });
    const bigger = await addPayout("po_big", 1_250_400, "2026-09-02");
    for (const p of [failed, usd, live]) {
      await expect(matchTransactionManually({ bankTransactionId: credit.id, kind: "payout", payoutId: p.id, actorId, confirmAmountMismatch: true })).rejects.toMatchObject({ code: "conflict" });
    }
    await expect(matchTransactionManually({ bankTransactionId: credit.id, kind: "payout", payoutId: bigger.id, actorId })).rejects.toMatchObject({ code: "conflict", details: { reason: "bank_amount_mismatch" } });
    const [p] = await db.select().from(payouts).where(eq(payouts.id, bigger.id));
    expect(p?.bankTransactionId).toBeNull();
    // Mit ausdruecklicher Bestaetigung: zugeordnet, Abweichung protokolliert.
    await matchTransactionManually({ bankTransactionId: credit.id, kind: "payout", payoutId: bigger.id, actorId, confirmAmountMismatch: true });
    const [event] = await db.select().from(controlEvents).where(eq(controlEvents.kind, "bank.matched_manually"));
    expect(event?.severity).toBe("warning");
    expect(event?.data).toMatchObject({ amountDifferenceCents: 125040 - 1_250_400 });
  });
});
