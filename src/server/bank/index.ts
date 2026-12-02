import "server-only";
import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, isNotNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { bankImports, bankTransactions, controlEvents, payouts } from "@/db/schema";
import { DomainError, type BankModule, type Paginated } from "@/server/contracts";
import { recordEvent } from "@/server/control/events";
import { businessDayKey, businessDaysBetween } from "@/server/control/time";
import { parseControlInput } from "@/server/control/validation";
import { stripeMode } from "@/server/payments/client";
import { parseCamt053 } from "./camt";
import { parseCsvStatement } from "./csv";
import type { ParsedBankRow, ParsedStatement } from "./parse-shared";

/**
 * Bank: Kontoauszug-Import (CSV mit Spaltenzuordnung, CAMT.053) und Abgleich mit Stripe-Auszahlungen.
 * Kein Open-Banking-Dienst (kostenpflichtig) - die Daten kommen ausschliesslich aus importierten Auszuegen.
 */

export { parseCsvStatement, CSV_FIELDS, normalizeHeader, type CsvField, type CsvMapping } from "./csv";
export { parseCamt053 } from "./camt";
export { parseAmountToCents, parseDateToKey, type ParsedBankRow, type ParsedStatement } from "./parse-shared";

/** Zuordnungsarten einer Kontobewegung (bank_transactions.matched_kind). */
export const MATCH_KINDS = ["payout", "expense", "tax_payment", "supplier", "other"] as const;
export type MatchKind = (typeof MATCH_KINDS)[number];

/** Fenster fuer den automatischen Abgleich: Gutschrift hoechstens so viele Werktage vor/nach dem Ankunftsdatum. */
export const RECONCILE_WINDOW_BUSINESS_DAYS = 3;
/**
 * Ereignisart, unter der der Schlusssaldo eines Auszugs zusaetzlich im Ereignisprotokoll steht. Massgeblich ist
 * bank_imports.closing_balance_cents/closing_balance_date; das Ereignis dient als Rueckfall fuer aeltere Importe.
 */
export const BANK_BALANCE_EVENT = "bank.statement_balance";
/** Hoechstgroesse einer Auszugsdatei (Zeichen). */
export const MAX_STATEMENT_CHARS = 10 * 1024 * 1024;

const importSchema = z.object({
  file: z.object({
    filename: z.string().trim().min(1).max(255),
    content: z.string().min(1).max(MAX_STATEMENT_CHARS),
  }),
  format: z.enum(["csv", "camt053"]),
  opts: z.object({
    actorId: z.uuid(),
    csvMapping: z.record(z.string(), z.string()).optional(),
    /** Konto fuer Auszuege ohne IBAN (z. B. CSV ohne Kontozeile). */
    accountIban: z.string().trim().max(40).optional(),
  }),
});

export function normalizeIban(value: string | null | undefined): string | null {
  const v = (value ?? "").replace(/\s+/g, "").toUpperCase();
  return v === "" ? null : v;
}

function normalizeForHash(value: string | null): string {
  return (value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Dublettenschluessel: Konto, Datum, Betrag, Waehrung, Verwendungszweck, Referenz, Gegenpartei und das
 * wievielte gleichartige Vorkommen in derselben Datei (zwei identische Gebuehren am selben Tag bleiben zwei Zeilen;
 * der erneute Import derselben Datei erzeugt dieselben Schluessel).
 */
export function dedupeHashes(iban: string | null, rows: ParsedBankRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = [
      (iban ?? "").toUpperCase(),
      r.bookingDate,
      String(r.amountCents),
      r.currency,
      normalizeForHash(r.description),
      normalizeForHash(r.reference),
      normalizeForHash(r.counterparty),
    ].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return createHash("sha256").update(`${base}|#${n}`).digest("hex");
  });
}

export type ImportStatementResult = {
  importId: string;
  rows: number;
  inserted: number;
  duplicates: number;
  /** Zeilen, die nicht gelesen werden konnten (Zeile + Grund). */
  errors: { line: number; message: string }[];
  closingBalance: ParsedStatement["closingBalance"];
  /** Konto, dem der Import zugeordnet wurde (aus der Datei, der Auswahl oder dem einzigen bekannten Konto). */
  accountIban: string | null;
  /** Hinweise, z. B. "period_overlaps_other_account". */
  warnings: string[];
  /** Ergebnis des automatischen Abgleichs nach dem Import. */
  matched: number;
};

/** Importiert einen Kontoauszug; Dubletten (dedupe_hash) werden uebersprungen, danach automatischer Abgleich. */
export async function importStatement(
  file: { filename: string; content: string },
  format: "csv" | "camt053",
  opts: { actorId: string; csvMapping?: Record<string, string>; accountIban?: string },
): Promise<ImportStatementResult> {
  if (format !== "csv" && format !== "camt053") {
    throw new DomainError("bank_format_unsupported", `Format ${String(format)} wird nicht unterstuetzt (csv, camt053).`, { format: String(format) });
  }
  const input = parseControlInput(importSchema, { file, format, opts });
  const parsed = input.format === "csv" ? parseCsvStatement(input.file.content, input.opts.csvMapping) : parseCamt053(input.file.content);
  if (parsed.rows.length === 0) {
    throw new DomainError("bank_file_invalid", parsed.errors.length > 0 ? `Keine gueltige Buchung gefunden (${parsed.errors.length} fehlerhafte Zeilen).` : "Der Auszug enthaelt keine Buchungen.", {
      errors: parsed.errors.slice(0, 10),
    });
  }
  const fileIban = normalizeIban(parsed.iban);
  const chosenIban = normalizeIban(input.opts.accountIban);
  if (fileIban && chosenIban && fileIban !== chosenIban) {
    throw new DomainError("invalid_input", "Die IBAN im Auszug weicht vom ausgewaehlten Konto ab.", { reason: "bank_account_mismatch", fileIban, chosenIban });
  }
  const dates = parsed.rows.map((r) => r.bookingDate).sort();
  const periodFrom = dates[0] ?? null;
  const periodTo = dates[dates.length - 1] ?? null;
  const db = await getDb();
  const warnings: string[] = [];

  const { importId, inserted, accountIban } = await db.transaction(async (tx) => {
    // Bekannte Konten; Importe ohne IBAN werden einem Konto zugeordnet (Auswahl oder einziges bekanntes Konto),
    // sonst wuerden Saldo und Buchungen desselben Kontos doppelt gezaehlt.
    const known = (await tx.selectDistinct({ iban: bankImports.accountIban }).from(bankImports).where(isNotNull(bankImports.accountIban)))
      .map((r) => normalizeIban(r.iban))
      .filter((v): v is string => v !== null);
    const knownSet = new Set(known);
    let iban = fileIban ?? chosenIban;
    if (!iban) {
      if (knownSet.size === 1) iban = [...knownSet][0] ?? null;
      else if (knownSet.size > 1) {
        throw new DomainError("invalid_input", "Der Auszug enthaelt keine IBAN; bitte das Konto auswaehlen.", { reason: "bank_account_required", accounts: [...knownSet] });
      }
    }
    // Aeltere Importe ohne IBAN gehoeren zum einzigen Konto: nachtragen (Saldo nicht doppelt) und ihre ohne IBAN
    // berechneten Dublettenschluessel beruecksichtigen (ueberlappende Umsaetze nicht doppelt importieren).
    let legacyHashes: string[] | null = null;
    if (iban && (knownSet.size === 0 || (knownSet.size === 1 && knownSet.has(iban)))) {
      await tx.update(bankImports).set({ accountIban: iban }).where(isNull(bankImports.accountIban));
      // Schluessel ohne IBAN koennen nur aus frueheren Importen ohne IBAN stammen, die diesem Konto gehoeren.
      legacyHashes = dedupeHashes(null, parsed.rows);
    } else if (iban && knownSet.size > 0) {
      const [unassigned] = await tx.select({ n: count() }).from(bankImports).where(isNull(bankImports.accountIban));
      if (Number(unassigned?.n ?? 0) > 0) warnings.push("unassigned_imports_exist");
    }
    if (iban && periodFrom && periodTo) {
      const [overlap] = await tx
        .select({ n: count() })
        .from(bankImports)
        .where(and(isNotNull(bankImports.accountIban), sql`${bankImports.accountIban} <> ${iban}`, lte(bankImports.periodFrom, periodTo), gte(bankImports.periodTo, periodFrom)));
      if (Number(overlap?.n ?? 0) > 0) warnings.push("period_overlaps_other_account");
    }
    const hashes = dedupeHashes(iban, parsed.rows);
    let skip = new Set<number>();
    if (legacyHashes) {
      const existing = new Set<string>();
      for (let i = 0; i < legacyHashes.length; i += 500) {
        const chunk = legacyHashes.slice(i, i + 500);
        const rows = await tx.select({ h: bankTransactions.dedupeHash }).from(bankTransactions).where(inArray(bankTransactions.dedupeHash, chunk));
        for (const r of rows) existing.add(r.h);
      }
      skip = new Set(legacyHashes.map((h, i) => (existing.has(h) ? i : -1)).filter((i) => i >= 0));
    }

    const [created] = await tx
      .insert(bankImports)
      .values({
        filename: input.file.filename,
        format: input.format,
        importedBy: input.opts.actorId,
        rows: parsed.rows.length,
        duplicates: 0,
        accountIban: iban,
        periodFrom,
        periodTo,
        closingBalanceCents: parsed.closingBalance?.amountCents ?? null,
        closingBalanceDate: parsed.closingBalance?.date ?? null,
      })
      .returning({ id: bankImports.id });
    if (!created) throw new DomainError("bank_file_invalid", "Import konnte nicht angelegt werden.");
    let insertedCount = 0;
    const CHUNK = 500;
    for (let i = 0; i < parsed.rows.length; i += CHUNK) {
      const chunk = parsed.rows
        .map((r, idx) => ({ r, idx }))
        .slice(i, i + CHUNK)
        .filter(({ idx }) => !skip.has(idx));
      if (chunk.length === 0) continue;
      const result = await tx
        .insert(bankTransactions)
        .values(
          chunk.map(({ r, idx }) => ({
            importId: created.id,
            bookingDate: r.bookingDate,
            valueDate: r.valueDate,
            amountCents: r.amountCents,
            currency: r.currency,
            counterparty: r.counterparty,
            description: r.description,
            reference: r.reference,
            dedupeHash: hashes[idx] ?? "",
          })),
        )
        .onConflictDoNothing({ target: bankTransactions.dedupeHash })
        .returning({ id: bankTransactions.id });
      insertedCount += result.length;
    }
    await tx
      .update(bankImports)
      .set({ duplicates: parsed.rows.length - insertedCount })
      .where(eq(bankImports.id, created.id));
    if (parsed.closingBalance) {
      await recordEvent(
        {
          kind: BANK_BALANCE_EVENT,
          message: `Kontoauszug ${input.file.filename}: Schlusssaldo zum ${parsed.closingBalance.date}`,
          data: { importId: created.id, balanceCents: parsed.closingBalance.amountCents, date: parsed.closingBalance.date, iban },
          entity: "bank_import",
          entityId: created.id,
          actorId: input.opts.actorId,
        },
        tx,
      );
    }
    return { importId: created.id, inserted: insertedCount, accountIban: iban };
  });

  const { matched } = await reconcile({ importId, actorId: null });
  return {
    importId,
    rows: parsed.rows.length,
    inserted,
    duplicates: parsed.rows.length - inserted,
    errors: parsed.errors.slice(0, 50),
    closingBalance: parsed.closingBalance,
    accountIban,
    warnings,
    matched,
  };
}

/* ------------------------------------------------------------------ */
/* Kontostand                                                          */
/* ------------------------------------------------------------------ */

export type BankBalance = {
  balanceCents: number;
  date: string;
  importedAt: Date;
  accounts: { iban: string | null; balanceCents: number; date: string }[];
  /** z. B. "unassigned_balance_ignored": Saldo eines Auszugs ohne IBAN neben mehreren bekannten Konten verworfen. */
  warnings: string[];
};

/**
 * Summe der juengsten Schlusssalden je Konto (aus importierten Auszuegen); null = kein Saldo bekannt.
 * Quelle: bank_imports.closing_balance_*; Rueckfall fuer Importe ohne diese Spalten: Ereignisse "bank.statement_balance".
 */
export async function getLatestBankBalance(): Promise<BankBalance | null> {
  const db = await getDb();
  const imports = await db
    .select({
      id: bankImports.id,
      iban: bankImports.accountIban,
      balanceCents: bankImports.closingBalanceCents,
      date: bankImports.closingBalanceDate,
      createdAt: bankImports.createdAt,
    })
    .from(bankImports)
    .where(and(isNotNull(bankImports.closingBalanceCents), isNotNull(bankImports.closingBalanceDate)))
    .orderBy(desc(bankImports.createdAt))
    .limit(500);
  const events = await db
    .select({ data: controlEvents.data, createdAt: controlEvents.createdAt })
    .from(controlEvents)
    .where(eq(controlEvents.kind, BANK_BALANCE_EVENT))
    .orderBy(desc(controlEvents.createdAt))
    .limit(500);
  const candidates: { iban: string | null; balanceCents: number; date: string; createdAt: Date }[] = [];
  const covered = new Set<string>();
  for (const row of imports) {
    if (row.balanceCents === null || row.date === null) continue;
    covered.add(row.id);
    candidates.push({ iban: normalizeIban(row.iban), balanceCents: row.balanceCents, date: row.date, createdAt: row.createdAt });
  }
  for (const row of events) {
    const d = row.data ?? {};
    if (typeof d.importId === "string" && covered.has(d.importId)) continue;
    const balanceCents = typeof d.balanceCents === "number" && Number.isSafeInteger(d.balanceCents) ? d.balanceCents : null;
    const date = typeof d.date === "string" ? d.date : null;
    if (balanceCents === null || date === null) continue;
    candidates.push({ iban: typeof d.iban === "string" ? normalizeIban(d.iban) : null, balanceCents, date, createdAt: row.createdAt });
  }
  // Salden ohne IBAN: beim einzigen bekannten Konto diesem zugerechnet, bei mehreren Konten verworfen (nicht addiert).
  const warnings: string[] = [];
  const ibans = new Set(candidates.map((c) => c.iban).filter((v): v is string => v !== null));
  if (ibans.size === 1) {
    const only = [...ibans][0] ?? null;
    for (const c of candidates) if (c.iban === null) c.iban = only;
  } else if (ibans.size > 1 && candidates.some((c) => c.iban === null)) {
    warnings.push("unassigned_balance_ignored");
    for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i]?.iban === null) candidates.splice(i, 1);
  }
  const latest = new Map<string, { iban: string | null; balanceCents: number; date: string; createdAt: Date }>();
  for (const c of candidates) {
    const key = c.iban ?? "";
    const current = latest.get(key);
    if (!current || c.date > current.date || (c.date === current.date && c.createdAt > current.createdAt)) latest.set(key, c);
  }
  if (latest.size === 0) return null;
  const accounts = [...latest.values()];
  return {
    balanceCents: accounts.reduce((s, a) => s + a.balanceCents, 0),
    date: accounts.reduce((m, a) => (a.date < m ? a.date : m), accounts[0]?.date ?? ""),
    importedAt: accounts.reduce((m, a) => (a.createdAt > m ? a.createdAt : m), accounts[0]?.createdAt ?? new Date(0)),
    accounts: accounts.map(({ iban, balanceCents, date }) => ({ iban, balanceCents, date })),
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* Abgleich                                                            */
/* ------------------------------------------------------------------ */

const reconcileSchema = z.object({ importId: z.uuid().optional(), actorId: z.uuid().nullish() }).prefault({});

type Candidate = { id: string; bookingDate: string; valueDate: string | null; amountCents: number; text: string };

/**
 * Bewertung einer Gutschrift fuer eine Auszahlung (hoeher = besser); null = passt nicht.
 * Pflicht: gleicher Betrag und Buchungs- oder Valutadatum hoechstens 3 Werktage vom Ankunftsdatum entfernt.
 * Bonus: Referenz/Verwendungszweck nennt die Auszahlungs-ID (po_...) oder "Stripe".
 */
export function scorePayoutMatch(payout: { stripePayoutId: string; amountCents: number; arrivalDay: string | null }, credit: Candidate): number | null {
  if (credit.amountCents !== payout.amountCents || payout.arrivalDay === null) return null;
  const days = Math.min(
    businessDaysBetween(credit.bookingDate, payout.arrivalDay),
    credit.valueDate ? businessDaysBetween(credit.valueDate, payout.arrivalDay) : Number.POSITIVE_INFINITY,
  );
  if (days > RECONCILE_WINDOW_BUSINESS_DAYS) return null;
  const haystack = credit.text.toLowerCase();
  let score = 10 - days;
  if (haystack.includes(payout.stripePayoutId.toLowerCase())) score += 100;
  else if (haystack.includes("stripe")) score += 20;
  return score;
}

/** Ordnet Gutschriften den Stripe-Auszahlungen zu (Betrag, Datum +/- 3 Werktage, Referenz). Mehrdeutige Faelle bleiben offen. */
export async function reconcile(opts?: { importId?: string; actorId?: string | null }): Promise<{ matched: number; unmatched: number }> {
  const o = parseControlInput(reconcileSchema, opts ?? {});
  const db = await getDb();
  const creditConditions: SQL[] = [gt(bankTransactions.amountCents, 0), isNull(bankTransactions.matchedKind), eq(bankTransactions.currency, "EUR")];
  if (o.importId) creditConditions.push(eq(bankTransactions.importId, o.importId));
  const credits: Candidate[] = (
    await db
      .select({
        id: bankTransactions.id,
        bookingDate: bankTransactions.bookingDate,
        valueDate: bankTransactions.valueDate,
        amountCents: bankTransactions.amountCents,
        description: bankTransactions.description,
        reference: bankTransactions.reference,
        counterparty: bankTransactions.counterparty,
      })
      .from(bankTransactions)
      .where(and(...creditConditions))
      .orderBy(asc(bankTransactions.bookingDate))
  ).map((c) => ({ ...c, text: [c.description, c.reference, c.counterparty].filter(Boolean).join(" ") }));
  const openPayouts = await db
    .select({ id: payouts.id, stripePayoutId: payouts.stripePayoutId, amountCents: payouts.amountCents, arrivalDate: payouts.arrivalDate })
    .from(payouts)
    .where(
      and(
        isNull(payouts.bankTransactionId),
        inArray(payouts.status, ["paid", "in_transit"]),
        sql`upper(${payouts.currency}) = 'EUR'`,
        eq(payouts.livemode, stripeMode() === "live"),
        isNotNull(payouts.arrivalDate),
      ),
    )
    .orderBy(asc(payouts.arrivalDate));

  // Je Auszahlung die Kandidaten bewerten; Auszahlungen mit wenigen Kandidaten zuerst (weniger Verwechslung).
  const options = openPayouts
    .map((p) => {
      const arrivalDay = p.arrivalDate ? businessDayKey(p.arrivalDate) : null;
      const scored = credits
        .map((c) => ({ credit: c, score: scorePayoutMatch({ stripePayoutId: p.stripePayoutId, amountCents: p.amountCents, arrivalDay }, c) }))
        .filter((s): s is { credit: Candidate; score: number } => s.score !== null)
        .sort((a, b) => b.score - a.score);
      return { payout: p, scored };
    })
    .filter((x) => x.scored.length > 0)
    .sort((a, b) => a.scored.length - b.scored.length);

  const taken = new Set<string>();
  const pairs: { payoutId: string; transactionId: string; stripePayoutId: string }[] = [];
  for (const { payout, scored } of options) {
    const free = scored.filter((s) => !taken.has(s.credit.id));
    const [best, second] = free;
    if (!best) continue;
    // Gleich gute Alternativen: nicht raten, manuell abgleichen lassen.
    if (second && second.score === best.score) continue;
    taken.add(best.credit.id);
    pairs.push({ payoutId: payout.id, transactionId: best.credit.id, stripePayoutId: payout.stripePayoutId });
  }

  let matched = 0;
  if (pairs.length > 0) {
    matched = await db.transaction(async (tx) => {
      let n = 0;
      const now = new Date();
      for (const pair of pairs) {
        const updated = await tx
          .update(bankTransactions)
          .set({ matchedPayoutId: pair.payoutId, matchedKind: "payout", matchedAt: now, matchedBy: o.actorId ?? null })
          .where(and(eq(bankTransactions.id, pair.transactionId), isNull(bankTransactions.matchedKind)))
          .returning({ id: bankTransactions.id });
        if (updated.length === 0) continue;
        const linked = await tx
          .update(payouts)
          .set({ bankTransactionId: pair.transactionId, updatedAt: now })
          .where(and(eq(payouts.id, pair.payoutId), isNull(payouts.bankTransactionId)))
          .returning({ id: payouts.id });
        if (linked.length === 0) {
          // Parallel bereits zugeordnet: Bankseite zuruecksetzen.
          await tx
            .update(bankTransactions)
            .set({ matchedPayoutId: null, matchedKind: null, matchedAt: null, matchedBy: null })
            .where(eq(bankTransactions.id, pair.transactionId));
          continue;
        }
        n++;
      }
      if (n > 0) {
        await recordEvent(
          {
            kind: "bank.reconciled",
            message: `${n} Stripe-Auszahlung(en) automatisch einer Bankgutschrift zugeordnet`,
            data: { matched: n, payouts: pairs.slice(0, 50).map((p) => p.stripePayoutId), importId: o.importId ?? null },
            actorId: o.actorId ?? null,
          },
          tx,
        );
      }
      return n;
    });
  }
  const unmatchedConditions: SQL[] = [gt(bankTransactions.amountCents, 0), isNull(bankTransactions.matchedKind)];
  if (o.importId) unmatchedConditions.push(eq(bankTransactions.importId, o.importId));
  const [rest] = await db.select({ n: count() }).from(bankTransactions).where(and(...unmatchedConditions));
  return { matched, unmatched: Number(rest?.n ?? 0) };
}

const manualSchema = z
  .object({
    bankTransactionId: z.uuid(),
    kind: z.enum(MATCH_KINDS),
    payoutId: z.uuid().nullish(),
    actorId: z.uuid(),
    /** Ausdrueckliche Bestaetigung, dass Gutschrift und Auszahlung betragsmaessig abweichen (wird protokolliert). */
    confirmAmountMismatch: z.boolean().optional(),
  })
  .refine((v) => v.kind !== "payout" || !!v.payoutId, { message: "Bei kind=payout ist payoutId Pflicht", path: ["payoutId"] });

/** Manueller Abgleich einer Kontobewegung (Verwaltung; Berechtigung prueft der Aufrufer). */
export async function matchTransactionManually(input: {
  bankTransactionId: string;
  kind: MatchKind;
  payoutId?: string | null;
  actorId: string;
  confirmAmountMismatch?: boolean;
}): Promise<void> {
  const v = parseControlInput(manualSchema, input);
  const db = await getDb();
  await db.transaction(async (tx) => {
    // Zeilensperre: paralleler Doppelabgleich derselben Bewegung bzw. Auszahlung ist ausgeschlossen.
    const [txRow] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id, v.bankTransactionId)).limit(1).for("update");
    if (!txRow) throw new DomainError("not_found", "Kontobewegung nicht gefunden", { bankTransactionId: v.bankTransactionId });
    if (txRow.matchedKind !== null) throw new DomainError("conflict", "Kontobewegung ist bereits zugeordnet", { bankTransactionId: v.bankTransactionId });
    const now = new Date();
    let differenceCents: number | null = null;
    if (v.kind === "payout" && v.payoutId) {
      if (txRow.amountCents <= 0) throw new DomainError("conflict", "Eine Auszahlung kann nur einer Gutschrift zugeordnet werden");
      const [payout] = await tx.select().from(payouts).where(eq(payouts.id, v.payoutId)).limit(1).for("update");
      if (!payout) throw new DomainError("not_found", "Auszahlung nicht gefunden", { payoutId: v.payoutId });
      if (payout.bankTransactionId !== null) throw new DomainError("conflict", "Auszahlung ist bereits zugeordnet", { payoutId: v.payoutId });
      if (payout.status !== "paid" && payout.status !== "in_transit") {
        throw new DomainError("conflict", "Nur ausgezahlte oder unterwegs befindliche Auszahlungen koennen zugeordnet werden", { payoutId: payout.id, status: payout.status });
      }
      if (payout.currency.toUpperCase() !== "EUR" || txRow.currency.toUpperCase() !== "EUR") {
        throw new DomainError("conflict", "Waehrung der Auszahlung bzw. Kontobewegung ist nicht EUR", { payoutCurrency: payout.currency, transactionCurrency: txRow.currency });
      }
      if (payout.livemode !== (stripeMode() === "live")) {
        throw new DomainError("conflict", "Auszahlung gehoert zum anderen Stripe-Modus (Test/Live)", { payoutId: payout.id, livemode: payout.livemode });
      }
      if (payout.amountCents !== txRow.amountCents) {
        differenceCents = txRow.amountCents - payout.amountCents;
        if (!v.confirmAmountMismatch) {
          throw new DomainError("conflict", "Betrag der Gutschrift weicht von der Auszahlung ab (Bestaetigung erforderlich)", {
            reason: "bank_amount_mismatch",
            transactionCents: txRow.amountCents,
            payoutCents: payout.amountCents,
            differenceCents,
          });
        }
      }
      const linked = await tx
        .update(payouts)
        .set({ bankTransactionId: txRow.id, updatedAt: now })
        .where(and(eq(payouts.id, payout.id), isNull(payouts.bankTransactionId)))
        .returning({ id: payouts.id });
      if (linked.length === 0) throw new DomainError("conflict", "Auszahlung ist bereits zugeordnet", { payoutId: v.payoutId });
    }
    const updated = await tx
      .update(bankTransactions)
      .set({ matchedKind: v.kind, matchedPayoutId: v.kind === "payout" ? (v.payoutId ?? null) : null, matchedAt: now, matchedBy: v.actorId })
      .where(and(eq(bankTransactions.id, txRow.id), isNull(bankTransactions.matchedKind)))
      .returning({ id: bankTransactions.id });
    if (updated.length === 0) throw new DomainError("conflict", "Kontobewegung ist bereits zugeordnet", { bankTransactionId: v.bankTransactionId });
    await recordEvent(
      {
        kind: "bank.matched_manually",
        ...(differenceCents !== null ? { severity: "warning" as const } : {}),
        message: `Kontobewegung vom ${txRow.bookingDate} manuell zugeordnet (${v.kind})`,
        data: { bankTransactionId: txRow.id, kind: v.kind, payoutId: v.payoutId ?? null, amountCents: txRow.amountCents, amountDifferenceCents: differenceCents },
        entity: "bank_transaction",
        entityId: txRow.id,
        actorId: v.actorId,
      },
      tx,
    );
  });
}

/** Hebt eine Zuordnung auf (auch automatische). */
export async function unmatchTransaction(input: { bankTransactionId: string; actorId: string }): Promise<void> {
  const v = parseControlInput(z.object({ bankTransactionId: z.uuid(), actorId: z.uuid() }), input);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [txRow] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id, v.bankTransactionId)).limit(1);
    if (!txRow) throw new DomainError("not_found", "Kontobewegung nicht gefunden", { bankTransactionId: v.bankTransactionId });
    if (txRow.matchedKind === null) return;
    const now = new Date();
    await tx.update(payouts).set({ bankTransactionId: null, updatedAt: now }).where(eq(payouts.bankTransactionId, txRow.id));
    await tx
      .update(bankTransactions)
      .set({ matchedKind: null, matchedPayoutId: null, matchedAt: null, matchedBy: null })
      .where(eq(bankTransactions.id, txRow.id));
    await recordEvent(
      {
        kind: "bank.unmatched",
        severity: "info",
        message: `Zuordnung der Kontobewegung vom ${txRow.bookingDate} aufgehoben`,
        data: { bankTransactionId: txRow.id, previousKind: txRow.matchedKind, payoutId: txRow.matchedPayoutId },
        entity: "bank_transaction",
        entityId: txRow.id,
        actorId: v.actorId,
      },
      tx,
    );
  });
}

/* ------------------------------------------------------------------ */
/* Listen fuer die Verwaltung                                          */
/* ------------------------------------------------------------------ */

export type BankImportRow = typeof bankImports.$inferSelect;
export type BankTransactionRow = typeof bankTransactions.$inferSelect & { payoutStripeId: string | null };
export type PayoutRow = typeof payouts.$inferSelect;

export async function listBankImports(query?: { page?: number; pageSize?: number }): Promise<Paginated<BankImportRow>> {
  const q = parseControlInput(z.object({ page: z.number().int().min(1).default(1), pageSize: z.number().int().min(1).max(100).default(10) }).prefault({}), query);
  const db = await getDb();
  const [total] = await db.select({ n: count() }).from(bankImports);
  const items = await db
    .select()
    .from(bankImports)
    .orderBy(desc(bankImports.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return { items, total: Number(total?.n ?? 0), page: q.page, pageSize: q.pageSize };
}

const txListSchema = z
  .object({
    importId: z.uuid().optional(),
    status: z.enum(["all", "matched", "unmatched"]).default("all"),
    direction: z.enum(["all", "credit", "debit"]).default("all"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(200).default(50),
  })
  .prefault({});

export type BankTransactionFilter = z.input<typeof txListSchema>;

export async function listBankTransactions(filter?: BankTransactionFilter): Promise<Paginated<BankTransactionRow>> {
  const f = parseControlInput(txListSchema, filter);
  const conditions: SQL[] = [];
  if (f.importId) conditions.push(eq(bankTransactions.importId, f.importId));
  if (f.status === "matched") conditions.push(isNotNull(bankTransactions.matchedKind));
  if (f.status === "unmatched") conditions.push(isNull(bankTransactions.matchedKind));
  if (f.direction === "credit") conditions.push(gt(bankTransactions.amountCents, 0));
  if (f.direction === "debit") conditions.push(lt(bankTransactions.amountCents, 0));
  if (f.from) conditions.push(gte(bankTransactions.bookingDate, f.from));
  if (f.to) conditions.push(lte(bankTransactions.bookingDate, f.to));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const db = await getDb();
  const [total] = await db.select({ n: count() }).from(bankTransactions).where(where);
  const rows = await db
    .select({ t: bankTransactions, payoutStripeId: payouts.stripePayoutId })
    .from(bankTransactions)
    .leftJoin(payouts, eq(payouts.id, bankTransactions.matchedPayoutId))
    .where(where)
    .orderBy(desc(bankTransactions.bookingDate), desc(bankTransactions.createdAt))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  return { items: rows.map((r) => ({ ...r.t, payoutStripeId: r.payoutStripeId })), total: Number(total?.n ?? 0), page: f.page, pageSize: f.pageSize };
}

/** Auszahlungen ohne zugeordnete Bankgutschrift (fuer den manuellen Abgleich). */
export async function listUnmatchedPayouts(limit = 100): Promise<PayoutRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(payouts)
    .where(
      and(
        isNull(payouts.bankTransactionId),
        inArray(payouts.status, ["paid", "in_transit"]),
        sql`upper(${payouts.currency}) = 'EUR'`,
        eq(payouts.livemode, stripeMode() === "live"),
      ),
    )
    .orderBy(desc(payouts.arrivalDate))
    .limit(Math.min(Math.max(1, limit), 500));
}

const _contract: BankModule = { importStatement, reconcile };
void _contract;
