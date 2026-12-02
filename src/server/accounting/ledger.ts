import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type DbOrTx } from "@/db";
import { expenses, invoices, ledgerEntries, orders, payments, purchaseOrders, refunds } from "@/db/schema";
import { writeAudit } from "@/server/auth/audit";
import { DomainError, type AccountingModule } from "@/server/contracts";
import { assertPeriodOpen, isTransactionHandle, type ActorRef } from "./periods";
import { parseInput, romeDate } from "./shared";

export const LEDGER_TYPES = [
  "sale",
  "refund",
  "stripe_fee",
  "supplier_cost",
  "shipping_cost",
  "expense",
  "tax_payment",
  "payout",
  "other",
] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

export type LedgerEntry = typeof ledgerEntries.$inferSelect;

/**
 * Praefix des dedupeKey einer Stornobuchung: "reversal:<id der stornierten Buchung>". Massgeblich fuer die Verknuepfung
 * ist ledger_entries.reversal_of_id (unique: je Buchung hoechstens ein Storno); der dedupeKey bleibt fuer die Idempotenz
 * und fuer Altbestand ohne reversal_of_id erhalten.
 */
export const REVERSAL_PREFIX = "reversal:";
/** Praefix manueller Korrekturbuchungen. */
export const MANUAL_PREFIX = "manual:";

const optionalId = z.uuid().nullish();
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format YYYY-MM-DD")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Ungueltiges Datum");

const ledgerEntrySchema = z.object({
  date: z.date().refine((d) => !Number.isNaN(d.getTime()), "Ungueltiges Datum"),
  type: z.enum(LEDGER_TYPES),
  description: z.string().trim().min(1).max(500),
  amountCents: z.number().int(),
  vatCents: z.number().int().optional(),
  vatRateBp: z.number().int().min(0).max(10000).nullish(),
  country: z
    .string()
    .trim()
    .length(2)
    .transform((c) => c.toUpperCase())
    .nullish(),
  taxTreatment: z.string().trim().min(1).max(64).nullish(),
  orderId: optionalId,
  invoiceId: optionalId,
  purchaseOrderId: optionalId,
  expenseId: optionalId,
  paymentId: optionalId,
  refundId: optionalId,
  dedupeKey: z.string().trim().min(1).max(200),
});

/** Buchungswerte mit Geschaeftstag als "YYYY-MM-DD" (intern). */
export type LedgerInsert = {
  date: string;
  type: LedgerType;
  description: string;
  amountCents: number;
  vatCents?: number;
  vatRateBp?: number | null;
  country?: string | null;
  taxTreatment?: string | null;
  orderId?: string | null;
  invoiceId?: string | null;
  purchaseOrderId?: string | null;
  expenseId?: string | null;
  paymentId?: string | null;
  refundId?: string | null;
  dedupeKey: string;
  /** Stornobuchung: ID der stornierten Buchung. */
  reversalOfId?: string | null;
  /** Begruendung eines Stornos bzw. einer manuellen Korrektur. */
  correctionReason?: string | null;
};

/**
 * Zentrale Schreibstelle des Journals. Buchungen sind unveraenderlich: es wird nur eingefuegt, nie geaendert
 * oder geloescht (Korrektur ausschliesslich per Storno-/Gegenbuchung).
 * - Ein bereits vorhandener dedupeKey ist ein No-op (Idempotenz), auch wenn die Periode inzwischen gesperrt ist.
 * - Neue Buchungen in einem gesperrten Monat: DomainError("period_locked").
 * Gibt die ID der neuen Buchung zurueck, oder null, wenn sie schon bestand.
 */
export async function postLedgerEntry(values: LedgerInsert, db: DbOrTx): Promise<string | null> {
  // Ohne Transaktion: eigene Transaktion, damit die Periodensperre (FOR SHARE) bis zum Einfuegen gehalten wird.
  if (!isTransactionHandle(db)) return (db as Db).transaction((tx) => insertLedgerEntry(values, tx));
  return insertLedgerEntry(values, db);
}

async function insertLedgerEntry(values: LedgerInsert, db: DbOrTx): Promise<string | null> {
  const existing = await db.select({ id: ledgerEntries.id }).from(ledgerEntries).where(eq(ledgerEntries.dedupeKey, values.dedupeKey)).limit(1);
  if (existing.length > 0) return null;
  await assertPeriodOpen(values.date, db);
  const inserted = await db
    .insert(ledgerEntries)
    .values({
      date: values.date,
      type: values.type,
      description: values.description.slice(0, 500),
      amountCents: values.amountCents,
      vatCents: values.vatCents ?? 0,
      vatRateBp: values.vatRateBp ?? null,
      country: values.country ?? null,
      taxTreatment: values.taxTreatment ?? null,
      orderId: values.orderId ?? null,
      invoiceId: values.invoiceId ?? null,
      purchaseOrderId: values.purchaseOrderId ?? null,
      expenseId: values.expenseId ?? null,
      paymentId: values.paymentId ?? null,
      refundId: values.refundId ?? null,
      dedupeKey: values.dedupeKey,
      reversalOfId: values.reversalOfId ?? null,
      correctionReason: values.correctionReason?.slice(0, 500) ?? null,
    })
    .onConflictDoNothing({ target: ledgerEntries.dedupeKey })
    .returning({ id: ledgerEntries.id });
  return inserted[0]?.id ?? null;
}

/**
 * Journalbuchung. Der dedupeKey macht den Aufruf idempotent.
 * Mit `tx` nimmt die Buchung an einer fremden Transaktion teil.
 * Das Buchungsdatum ist der Kalendertag in italienischer Zeit; liegt er in einer gesperrten Periode,
 * wird DomainError("period_locked") geworfen.
 */
export const recordLedgerEntry: AccountingModule["recordLedgerEntry"] = async (entry, tx?: DbOrTx) => {
  const e = parseInput(ledgerEntrySchema, entry);
  const db = tx ?? (await getDb());
  await postLedgerEntry({ ...e, date: romeDate(e.date) }, db);
};

/* ------------------------------------------------------------------ */
/* Storno und Korrekturbuchung                                         */
/* ------------------------------------------------------------------ */

/** Gegenbuchung zu `entry` (gleiche Art, Verweise und Steuermerkmale, umgekehrtes Vorzeichen). */
export function reversalValues(entry: LedgerEntry, opts: { date?: string; description: string; reason?: string | null }): LedgerInsert {
  return {
    date: opts.date ?? entry.date,
    type: entry.type,
    description: opts.description,
    amountCents: -entry.amountCents,
    vatCents: -entry.vatCents,
    vatRateBp: entry.vatRateBp,
    country: entry.country,
    taxTreatment: entry.taxTreatment,
    orderId: entry.orderId,
    invoiceId: entry.invoiceId,
    purchaseOrderId: entry.purchaseOrderId,
    expenseId: entry.expenseId,
    paymentId: entry.paymentId,
    refundId: entry.refundId,
    dedupeKey: `${REVERSAL_PREFIX}${entry.id}`,
    reversalOfId: entry.id,
    correctionReason: opts.reason ?? null,
  };
}

/** ID der von `entry` stornierten Buchung (reversal_of_id; Altbestand: dedupeKey "reversal:<id>"), sonst null. */
export function reversedEntryId(entry: Pick<LedgerEntry, "reversalOfId" | "dedupeKey">): string | null {
  if (entry.reversalOfId) return entry.reversalOfId;
  return entry.dedupeKey.startsWith(REVERSAL_PREFIX) ? entry.dedupeKey.slice(REVERSAL_PREFIX.length) : null;
}

/** Stornobuchungen zu den Buchungen `ids`: Map stornierte ID -> ID der Stornobuchung (neu und Altbestand). */
async function reversalsOf(ids: string[], db: DbOrTx): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (ids.length === 0) return result;
  const rows = await db
    .select({ id: ledgerEntries.id, reversalOfId: ledgerEntries.reversalOfId, dedupeKey: ledgerEntries.dedupeKey })
    .from(ledgerEntries)
    .where(
      or(
        inArray(ledgerEntries.reversalOfId, ids),
        inArray(
          ledgerEntries.dedupeKey,
          ids.map((id) => `${REVERSAL_PREFIX}${id}`),
        ),
      ),
    );
  for (const row of rows) {
    const target = reversedEntryId(row);
    if (target && !result.has(target)) result.set(target, row.id);
  }
  return result;
}

const reverseSchema = z.object({
  entryId: z.uuid(),
  reason: z.string().trim().min(5).max(300),
  /** Buchungsdatum des Stornos; Standard: Datum der Originalbuchung. */
  date: isoDateSchema.optional(),
});

/**
 * Storniert eine Buchung durch eine Gegenbuchung. Die Originalbuchung bleibt unveraendert.
 * Fehler: not_found, conflict (bereits storniert oder selbst ein Storno), period_locked.
 */
export async function reverseLedgerEntry(input: { entryId: string; reason: string; date?: string }, actor: ActorRef): Promise<{ reversalId: string }> {
  const data = parseInput(reverseSchema, input);
  const actorId = parseInput(z.uuid(), actor.id);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [entry] = await tx.select().from(ledgerEntries).where(eq(ledgerEntries.id, data.entryId)).for("update");
    if (!entry) throw new DomainError("not_found", "Buchung nicht gefunden", { entryId: data.entryId });
    if (reversedEntryId(entry)) {
      throw new DomainError("conflict", "Eine Stornobuchung kann nicht storniert werden", { entryId: entry.id });
    }
    if ((await reversalsOf([entry.id], tx)).has(entry.id)) {
      throw new DomainError("conflict", "Die Buchung wurde bereits storniert", { entryId: entry.id });
    }
    const values = reversalValues(entry, { date: data.date, description: `Storno: ${entry.description} - Grund: ${data.reason}`, reason: data.reason });
    const reversalId = await postLedgerEntry(values, tx);
    if (!reversalId) throw new DomainError("conflict", "Die Buchung wurde bereits storniert", { entryId: entry.id });
    await writeAudit(
      {
        action: "ledger.entry.reversed",
        entity: "ledger_entry",
        entityId: entry.id,
        data: { reversalId, reason: data.reason, date: values.date, amountCents: entry.amountCents, type: entry.type },
        actorId,
        actorEmail: actor.email ?? null,
        ip: actor.ip ?? null,
      },
      tx,
    );
    return { reversalId };
  });
}

/** Manuelle Buchungsarten: Verkaeufe und Erstattungen entstehen nur ueber Belege. */
export const MANUAL_LEDGER_TYPES = ["stripe_fee", "supplier_cost", "shipping_cost", "tax_payment", "payout", "other"] as const;

const correctionSchema = z.object({
  date: isoDateSchema,
  type: z.enum(MANUAL_LEDGER_TYPES),
  description: z.string().trim().min(3).max(400),
  amountCents: z
    .number()
    .int()
    .refine((v) => v !== 0, "Betrag darf nicht 0 sein"),
  vatCents: z.number().int().default(0),
  reason: z.string().trim().min(5).max(300),
  invoiceId: optionalId,
  expenseId: optionalId,
  paymentId: optionalId,
  orderId: optionalId,
  purchaseOrderId: optionalId,
  refundId: optionalId,
});

export type CorrectionEntryInput = z.input<typeof correctionSchema>;

/**
 * Manuelle Korrektur-/Gegenbuchung mit Pflicht-Begruendung und optionaler Belegzuordnung
 * (Dokument, Ausgabe, Zahlung, Bestellung, Lieferantenbestellung, Erstattung). Verweise werden geprueft.
 */
export async function createCorrectionEntry(input: CorrectionEntryInput, actor: ActorRef): Promise<{ entryId: string }> {
  const data = parseInput(correctionSchema, input);
  const actorId = parseInput(z.uuid(), actor.id);
  if (Math.sign(data.vatCents) !== 0 && Math.sign(data.vatCents) !== Math.sign(data.amountCents)) {
    throw new DomainError("invalid_input", "Die IVA muss dasselbe Vorzeichen wie der Betrag haben");
  }
  if (Math.abs(data.vatCents) > Math.abs(data.amountCents)) throw new DomainError("invalid_input", "Die IVA ist hoeher als der Betrag");
  const db = await getDb();
  return db.transaction(async (tx) => {
    await assertReferencesExist(tx, data);
    const entryId = await postLedgerEntry(
      {
        date: data.date,
        type: data.type,
        description: `${data.description} (Korrektur: ${data.reason})`,
        amountCents: data.amountCents,
        vatCents: data.vatCents,
        invoiceId: data.invoiceId ?? null,
        expenseId: data.expenseId ?? null,
        paymentId: data.paymentId ?? null,
        orderId: data.orderId ?? null,
        purchaseOrderId: data.purchaseOrderId ?? null,
        refundId: data.refundId ?? null,
        dedupeKey: `${MANUAL_PREFIX}${randomUUID()}`,
        correctionReason: data.reason,
      },
      tx,
    );
    if (!entryId) throw new DomainError("conflict", "Buchung konnte nicht angelegt werden");
    await writeAudit(
      {
        action: "ledger.entry.corrected",
        entity: "ledger_entry",
        entityId: entryId,
        data: { date: data.date, type: data.type, amountCents: data.amountCents, vatCents: data.vatCents, reason: data.reason },
        actorId,
        actorEmail: actor.email ?? null,
        ip: actor.ip ?? null,
      },
      tx,
    );
    return { entryId };
  });
}

async function assertReferencesExist(
  tx: DbOrTx,
  refs: { invoiceId?: string | null; expenseId?: string | null; paymentId?: string | null; orderId?: string | null; purchaseOrderId?: string | null; refundId?: string | null },
): Promise<void> {
  const checks: [string | null | undefined, () => Promise<unknown[]>, string][] = [
    [refs.invoiceId, () => tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, refs.invoiceId ?? "")).limit(1), "invoiceId"],
    [refs.expenseId, () => tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.id, refs.expenseId ?? "")).limit(1), "expenseId"],
    [refs.paymentId, () => tx.select({ id: payments.id }).from(payments).where(eq(payments.id, refs.paymentId ?? "")).limit(1), "paymentId"],
    [refs.orderId, () => tx.select({ id: orders.id }).from(orders).where(eq(orders.id, refs.orderId ?? "")).limit(1), "orderId"],
    [
      refs.purchaseOrderId,
      () => tx.select({ id: purchaseOrders.id }).from(purchaseOrders).where(eq(purchaseOrders.id, refs.purchaseOrderId ?? "")).limit(1),
      "purchaseOrderId",
    ],
    [refs.refundId, () => tx.select({ id: refunds.id }).from(refunds).where(eq(refunds.id, refs.refundId ?? "")).limit(1), "refundId"],
  ];
  for (const [value, query, field] of checks) {
    if (!value) continue;
    if ((await query()).length === 0) throw new DomainError("not_found", `Verknuepfter Beleg nicht gefunden (${field})`, { field });
  }
}

/* ------------------------------------------------------------------ */
/* Lesen                                                               */
/* ------------------------------------------------------------------ */

export type LedgerListItem = LedgerEntry & {
  /** ID der Stornobuchung, falls diese Buchung storniert wurde. */
  reversedById: string | null;
  /** ID der stornierten Buchung, falls diese Buchung ein Storno ist. */
  reversesId: string | null;
  manual: boolean;
};

const listSchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
    types: z.array(z.enum(LEDGER_TYPES)).optional(),
    search: z.string().trim().min(1).max(100).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(500).default(100),
  })
  .refine((q) => q.from <= q.to, "from liegt nach to");

export type LedgerListQuery = z.input<typeof listSchema>;

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (m) => `\\${m}`);

/** Journal des Zeitraums (neueste zuerst) mit Storno-Verknuepfungen und Summen je Art. */
export async function listLedgerEntries(query: LedgerListQuery): Promise<{
  items: LedgerListItem[];
  total: number;
  page: number;
  pageSize: number;
  sumCents: number;
  sumVatCents: number;
  byType: { type: LedgerType; amountCents: number; vatCents: number; count: number }[];
}> {
  const q = parseInput(listSchema, query);
  const conditions: SQL[] = [gte(ledgerEntries.date, q.from), lte(ledgerEntries.date, q.to)];
  if (q.types && q.types.length > 0) conditions.push(inArray(ledgerEntries.type, q.types));
  if (q.search) {
    const match = or(ilike(ledgerEntries.description, `%${escapeLike(q.search)}%`), eq(ledgerEntries.dedupeKey, q.search));
    if (match) conditions.push(match);
  }
  const where = and(...conditions);
  const db = await getDb();
  const sums = await db
    .select({
      type: ledgerEntries.type,
      amountCents: sql<number>`coalesce(sum(${ledgerEntries.amountCents}), 0)::int`,
      vatCents: sql<number>`coalesce(sum(${ledgerEntries.vatCents}), 0)::int`,
      count: count(),
    })
    .from(ledgerEntries)
    .where(where)
    .groupBy(ledgerEntries.type);
  const rows = await db
    .select()
    .from(ledgerEntries)
    .where(where)
    .orderBy(desc(ledgerEntries.date), desc(ledgerEntries.createdAt), desc(ledgerEntries.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const reversedBy = await reversalsOf(
    rows.map((r) => r.id),
    db,
  );
  const items = rows.map((row) => ({
    ...row,
    reversedById: reversedBy.get(row.id) ?? null,
    reversesId: reversedEntryId(row),
    manual: row.dedupeKey.startsWith(MANUAL_PREFIX),
  }));
  const byType = LEDGER_TYPES.map((type) => {
    const s = sums.find((x) => x.type === type);
    return { type, amountCents: Number(s?.amountCents ?? 0), vatCents: Number(s?.vatCents ?? 0), count: Number(s?.count ?? 0) };
  });
  return {
    items,
    total: byType.reduce((a, b) => a + b.count, 0),
    page: q.page,
    pageSize: q.pageSize,
    sumCents: byType.reduce((a, b) => a + b.amountCents, 0),
    sumVatCents: byType.reduce((a, b) => a + b.vatCents, 0),
    byType,
  };
}

/** Eine Buchung (oder null). */
export async function getLedgerEntry(entryId: string): Promise<LedgerListItem | null> {
  const id = parseInput(z.uuid(), entryId);
  const db = await getDb();
  const [row] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.id, id));
  if (!row) return null;
  const reversedBy = await reversalsOf([row.id], db);
  return {
    ...row,
    reversedById: reversedBy.get(row.id) ?? null,
    reversesId: reversedEntryId(row),
    manual: row.dedupeKey.startsWith(MANUAL_PREFIX),
  };
}

/** true fuer die eigene Buchung einer Ausgabe ("expense:<id>" bzw. nach Aenderung "expense:<id>:rev:<revision>"). */
export function isOwnExpenseEntry(entry: Pick<LedgerEntry, "dedupeKey">, expenseId: string): boolean {
  const key = `expense:${expenseId}`;
  return entry.dedupeKey === key || entry.dedupeKey.startsWith(`${key}:rev:`);
}

/**
 * Noch nicht stornierte eigene Buchungen einer Ausgabe (ohne Stornobuchungen), aelteste zuerst.
 * Manuelle Korrekturbuchungen, die nur auf die Ausgabe verweisen (createCorrectionEntry mit expenseId), gehoeren nicht
 * dazu: sie bleiben beim Aendern und beim Loeschen der Ausgabe aktiv und werden nur ausdruecklich per Storno korrigiert.
 */
export async function activeExpenseEntries(expenseId: string, db: DbOrTx): Promise<LedgerEntry[]> {
  const rows = await db.select().from(ledgerEntries).where(eq(ledgerEntries.expenseId, expenseId)).orderBy(asc(ledgerEntries.createdAt));
  const reversed = new Set(rows.map(reversedEntryId).filter((id): id is string => id !== null));
  return rows.filter((r) => isOwnExpenseEntry(r, expenseId) && reversedEntryId(r) === null && !reversed.has(r.id));
}
