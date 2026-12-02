import "server-only";
import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { accountingPeriods } from "@/db/schema";
import { writeAudit } from "@/server/auth/audit";
import { DomainError } from "@/server/contracts";
import { parseInput, romeDate } from "./shared";

/**
 * Periodenabschluss (accounting_periods): ein gesperrter Monat nimmt keine neuen Journalbuchungen und keine
 * Aenderungen an Ausgaben mit Datum in diesem Monat mehr an. Die Pruefung erfolgt zentral in recordLedgerEntry
 * (bzw. postLedgerEntry), damit kein Buchungsweg sie umgehen kann.
 *
 * Berechtigungen prueft der Aufrufer: Sperren = finance.write, Entsperren nur Rolle owner.
 */

export type ActorRef = { id: string; email?: string | null; ip?: string | null };

export type AccountingPeriodView = {
  year: number;
  month: number;
  /** "YYYY-MM" */
  period: string;
  locked: boolean;
  lockedAt: Date | null;
  lockedBy: string | null;
  note: string | null;
};

const yearSchema = z.number().int().min(2000).max(2200);
const monthSchema = z.number().int().min(1).max(12);
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** true, wenn der Monat des Datums ("YYYY-MM-DD") gesperrt ist. */
export async function isDateLocked(isoDate: string, db?: DbOrTx): Promise<boolean> {
  const date = parseInput(isoDateSchema, isoDate);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const conn = db ?? (await getDb());
  const rows = await conn
    .select({ id: accountingPeriods.id })
    .from(accountingPeriods)
    .where(and(eq(accountingPeriods.year, year), eq(accountingPeriods.month, month), isNotNull(accountingPeriods.lockedAt)))
    .limit(1);
  return rows.length > 0;
}

/** true, wenn `db` ein Transaktions-Handle ist (nur Transaktionen haben rollback()). */
export function isTransactionHandle(db: DbOrTx | undefined): boolean {
  return db !== undefined && typeof (db as { rollback?: unknown }).rollback === "function";
}

/**
 * Wirft DomainError("period_locked"), wenn der Monat des Datums gesperrt ist. Innerhalb einer Transaktion mit deren tx aufrufen.
 *
 * Mit Transaktions-Handle wird die Periodenzeile angelegt (falls noch nicht vorhanden) und bis zum Ende der Transaktion
 * mit FOR SHARE gehalten. lockAccountingPeriod sperrt dieselbe Zeile mit FOR UPDATE und wartet daher, bis die buchende
 * Transaktion abgeschlossen ist; eine Buchung kann so nicht unbemerkt nach dem Monatsabschluss committen.
 */
export async function assertPeriodOpen(isoDate: string, db?: DbOrTx): Promise<void> {
  const locked = db && isTransactionHandle(db) ? await isDateLockedForPosting(isoDate, db) : await isDateLocked(isoDate, db);
  if (locked) {
    throw new DomainError("period_locked", `Die Buchungsperiode ${isoDate.slice(0, 7)} ist gesperrt`, { period: isoDate.slice(0, 7) });
  }
}

/** Sperrstatus mit Lesesperre auf der Periodenzeile (nur innerhalb einer Transaktion sinnvoll). */
async function isDateLockedForPosting(isoDate: string, tx: DbOrTx): Promise<boolean> {
  const date = parseInput(isoDateSchema, isoDate);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  await tx.insert(accountingPeriods).values({ year, month }).onConflictDoNothing({ target: [accountingPeriods.year, accountingPeriods.month] });
  const [row] = await tx
    .select({ lockedAt: accountingPeriods.lockedAt })
    .from(accountingPeriods)
    .where(and(eq(accountingPeriods.year, year), eq(accountingPeriods.month, month)))
    .for("share");
  return row?.lockedAt != null;
}

/**
 * Buchungsdatum fuer eine nachtraeglich bekannt gewordene Bewegung (z. B. Stripe-Gebuehr): das Originaldatum, solange
 * dessen Monat offen ist. Ist er bereits gesperrt, wird auf `now` (offene Periode) ausgewichen und das Originaldatum
 * ("YYYY-MM-DD", italienische Zeit) als `shiftedFrom` zurueckgegeben, damit es in die Buchungsbeschreibung kann.
 */
export async function ledgerDateInOpenPeriod(original: Date, db?: DbOrTx, now: Date = new Date()): Promise<{ date: Date; shiftedFrom: string | null }> {
  const iso = romeDate(original);
  if (!(await isDateLocked(iso, db))) return { date: original, shiftedFrom: null };
  return { date: now, shiftedFrom: iso };
}

/** Alle zwoelf Monate eines Jahres mit Sperrstatus. */
export async function listAccountingPeriods(year: number): Promise<AccountingPeriodView[]> {
  const y = parseInput(yearSchema, year);
  const db = await getDb();
  const rows = await db.select().from(accountingPeriods).where(eq(accountingPeriods.year, y));
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const row = rows.find((r) => r.month === month);
    return {
      year: y,
      month,
      period: `${y}-${pad2(month)}`,
      locked: row?.lockedAt != null,
      lockedAt: row?.lockedAt ?? null,
      lockedBy: row?.lockedBy ?? null,
      note: row?.note ?? null,
    };
  });
}

/** Gesperrte Monate ("YYYY-MM") eines Zeitraums. */
export async function lockedPeriodsBetween(from: string, to: string): Promise<string[]> {
  const range = parseInput(z.object({ from: isoDateSchema, to: isoDateSchema }), { from, to });
  const fromYear = Number(range.from.slice(0, 4));
  const toYear = Number(range.to.slice(0, 4));
  const db = await getDb();
  const rows = await db
    .select({ year: accountingPeriods.year, month: accountingPeriods.month })
    .from(accountingPeriods)
    .where(and(gte(accountingPeriods.year, fromYear), lte(accountingPeriods.year, toYear), isNotNull(accountingPeriods.lockedAt)));
  const fromKey = range.from.slice(0, 7);
  const toKey = range.to.slice(0, 7);
  return rows
    .map((r) => `${r.year}-${pad2(r.month)}`)
    .filter((key) => key >= fromKey && key <= toKey)
    .sort();
}

const lockSchema = z.object({
  year: yearSchema,
  month: monthSchema,
  note: z.string().trim().max(500).nullish(),
});

/** Sperrt einen Monat (idempotent: ein bereits gesperrter Monat bleibt unveraendert). Schreibt einen Audit-Eintrag. */
export async function lockAccountingPeriod(input: { year: number; month: number; note?: string | null }, actor: ActorRef): Promise<AccountingPeriodView> {
  const data = parseInput(lockSchema, input);
  const actorId = parseInput(z.uuid(), actor.id);
  const db = await getDb();
  await db.transaction(async (tx) => {
    // Zeile zuerst anlegen (ohne Sperre), dann FOR UPDATE: wartet auf laufende Buchungen, die die Zeile mit FOR SHARE halten.
    await tx
      .insert(accountingPeriods)
      .values({ year: data.year, month: data.month })
      .onConflictDoNothing({ target: [accountingPeriods.year, accountingPeriods.month] });
    const [existing] = await tx
      .select()
      .from(accountingPeriods)
      .where(and(eq(accountingPeriods.year, data.year), eq(accountingPeriods.month, data.month)))
      .for("update");
    if (!existing) throw new DomainError("not_found", "Periode nicht gefunden");
    if (existing.lockedAt) return;
    await tx
      .update(accountingPeriods)
      .set({ lockedAt: new Date(), lockedBy: actorId, note: data.note ?? existing.note })
      .where(eq(accountingPeriods.id, existing.id));
    await writeAudit(
      {
        action: "accounting.period.locked",
        entity: "accounting_period",
        entityId: `${data.year}-${pad2(data.month)}`,
        data: { year: data.year, month: data.month, note: data.note ?? null },
        actorId,
        actorEmail: actor.email ?? null,
        ip: actor.ip ?? null,
      },
      tx,
    );
  });
  const periods = await listAccountingPeriods(data.year);
  const view = periods[data.month - 1];
  if (!view) throw new DomainError("not_found", "Periode nicht gefunden");
  return view;
}

const unlockSchema = z.object({
  year: yearSchema,
  month: monthSchema,
  /** Pflicht: warum eine abgeschlossene Periode wieder geoeffnet wird (steht im Protokoll). */
  reason: z.string().trim().min(5).max(500),
});

/**
 * Entsperrt einen Monat. NUR fuer die Rolle owner (der Aufrufer prueft). Der Grund ist Pflicht und wird
 * zusammen mit dem bisherigen Sperrzeitpunkt im Audit-Log festgehalten.
 */
export async function unlockAccountingPeriod(input: { year: number; month: number; reason: string }, actor: ActorRef): Promise<AccountingPeriodView> {
  const data = parseInput(unlockSchema, input);
  const actorId = parseInput(z.uuid(), actor.id);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(accountingPeriods)
      .where(and(eq(accountingPeriods.year, data.year), eq(accountingPeriods.month, data.month)))
      .for("update");
    if (!existing?.lockedAt) {
      throw new DomainError("invalid_transition", "Die Periode ist nicht gesperrt", { year: data.year, month: data.month });
    }
    await tx.update(accountingPeriods).set({ lockedAt: null, lockedBy: null }).where(eq(accountingPeriods.id, existing.id));
    await writeAudit(
      {
        action: "accounting.period.unlocked",
        entity: "accounting_period",
        entityId: `${data.year}-${pad2(data.month)}`,
        data: {
          year: data.year,
          month: data.month,
          reason: data.reason,
          previouslyLockedAt: existing.lockedAt.toISOString(),
          previouslyLockedBy: existing.lockedBy,
        },
        actorId,
        actorEmail: actor.email ?? null,
        ip: actor.ip ?? null,
      },
      tx,
    );
  });
  const periods = await listAccountingPeriods(data.year);
  const view = periods[data.month - 1];
  if (!view) throw new DomainError("not_found", "Periode nicht gefunden");
  return view;
}
