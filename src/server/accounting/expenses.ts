import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, ilike, lte, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { expenseRevisions, expenses } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { activeExpenseEntries, postLedgerEntry, reversalValues, type LedgerInsert } from "./ledger";
import { assertPeriodOpen } from "./periods";
import { parseInput, uuidSchema } from "./shared";

export type Expense = typeof expenses.$inferSelect;

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format YYYY-MM-DD")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Ungueltiges Datum");

const expenseFields = {
  /** Belegdatum "YYYY-MM-DD". */
  date: isoDateSchema,
  vendor: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  category: z.string().trim().min(1).max(100),
  documentNumber: z.string().trim().max(100).nullish(),
  netCents: z.number().int().min(0),
  vatCents: z.number().int().min(0).default(0),
  /** Optional; muss netCents + vatCents entsprechen. */
  totalCents: z.number().int().min(0).optional(),
  vendorCountry: z
    .string()
    .trim()
    .length(2)
    .transform((c) => c.toUpperCase())
    .nullish(),
  createdBy: z.uuid().nullish(),
};

const createExpenseSchema = z.object(expenseFields);
// Ohne Standardwert fuer vatCents: ein fehlendes Feld bedeutet "unveraendert", nicht 0.
const updateExpenseSchema = z
  .object({ ...expenseFields, vatCents: z.number().int().min(0) })
  .omit({ createdBy: true })
  .partial();

export type CreateExpenseInput = z.input<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.input<typeof updateExpenseSchema>;

const expenseDedupeKey = (expenseId: string): string => `expense:${expenseId}`;

function resolveTotal(netCents: number, vatCents: number, totalCents: number | undefined): number {
  const total = netCents + vatCents;
  if (totalCents !== undefined && totalCents !== total) {
    throw new DomainError("expense_total_mismatch", "totalCents muss netCents + vatCents entsprechen", { netCents, vatCents, totalCents });
  }
  return total;
}

function ledgerValues(expense: Expense, dedupeKey: string): LedgerInsert {
  return {
    date: expense.date,
    type: "expense",
    description: `${expense.vendor} - ${expense.description}`.slice(0, 500),
    // Ausgabe: negativ, enthaltene Vorsteuer mit gleichem Vorzeichen.
    amountCents: -expense.totalCents,
    vatCents: -expense.vatCents,
    vatRateBp: null,
    country: expense.vendorCountry,
    expenseId: expense.id,
    dedupeKey,
  };
}

/** Felder einer Ausgabe fuer die Aenderungshistorie (expense_revisions.before/after). */
function snapshot(expense: Expense): Record<string, unknown> {
  return {
    date: expense.date,
    vendor: expense.vendor,
    description: expense.description,
    category: expense.category,
    documentNumber: expense.documentNumber,
    netCents: expense.netCents,
    vatCents: expense.vatCents,
    totalCents: expense.totalCents,
    vendorCountry: expense.vendorCountry,
  };
}

/** Aenderungen, die die Journalbuchung betreffen (Kategorie und Belegnummer nicht). */
function ledgerRelevantChange(before: Expense, after: Expense): boolean {
  return (
    before.date !== after.date ||
    before.totalCents !== after.totalCents ||
    before.vatCents !== after.vatCents ||
    before.vendor !== after.vendor ||
    before.description !== after.description ||
    before.vendorCountry !== after.vendorCountry
  );
}

const reasonSchema = z.string().trim().min(5, "Bitte eine Begruendung angeben (mindestens 5 Zeichen)").max(500);
const changeMetaSchema = z.object({ reason: reasonSchema, actorId: z.uuid().nullish() });

/** Pflichtangaben einer Aenderung: Begruendung (steht in expense_revisions) und Akteur. */
export type ExpenseChangeMeta = z.input<typeof changeMetaSchema>;

/** Storniert alle noch aktiven Journalbuchungen der Ausgabe (Gegenbuchung mit dem jeweiligen Originaldatum). */
async function reverseActiveEntries(tx: DbOrTx, expenseId: string, note: string): Promise<void> {
  for (const entry of await activeExpenseEntries(expenseId, tx)) {
    await postLedgerEntry(reversalValues(entry, { description: `Storno: ${entry.description} - ${note}`, reason: note }), tx);
  }
}

/**
 * Legt eine Ausgabe an, bucht sie im Journal (type expense, negativ) und schreibt den ersten Eintrag der
 * Aenderungshistorie. Liegt das Belegdatum in einer gesperrten Periode: DomainError("period_locked").
 */
export async function createExpense(input: CreateExpenseInput): Promise<Expense> {
  const data = parseInput(createExpenseSchema, input);
  const totalCents = resolveTotal(data.netCents, data.vatCents, data.totalCents);
  const db = await getDb();
  return db.transaction(async (tx) => {
    await assertPeriodOpen(data.date, tx);
    const [expense] = await tx
      .insert(expenses)
      .values({
        date: data.date,
        vendor: data.vendor,
        description: data.description,
        category: data.category,
        documentNumber: data.documentNumber || null,
        netCents: data.netCents,
        vatCents: data.vatCents,
        totalCents,
        vendorCountry: data.vendorCountry ?? null,
        createdBy: data.createdBy ?? null,
      })
      .returning();
    if (!expense) throw new DomainError("expense_insert_failed", "Ausgabe konnte nicht gespeichert werden");
    await postLedgerEntry(ledgerValues(expense, expenseDedupeKey(expense.id)), tx);
    await tx
      .insert(expenseRevisions)
      .values({ expenseId: expense.id, action: "create", changedBy: data.createdBy ?? null, before: null, after: snapshot(expense), reason: null });
    return expense;
  });
}

/**
 * Aendert eine Ausgabe. Begruendung ist Pflicht (Aenderungshistorie). Das Journal bleibt unveraendert:
 * betrifft die Aenderung die Buchung, wird die bisherige Buchung storniert und eine neue gebucht.
 * Gesperrte Periode (altes oder neues Datum): DomainError("period_locked").
 */
export async function updateExpense(expenseId: string, patch: UpdateExpenseInput, meta: ExpenseChangeMeta): Promise<Expense> {
  const id = parseInput(uuidSchema, expenseId);
  const data = parseInput(updateExpenseSchema, patch);
  const change = parseInput(changeMetaSchema, meta);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update");
    if (!current) throw new DomainError("expense_not_found", "Ausgabe nicht gefunden", { expenseId: id });
    await assertPeriodOpen(current.date, tx);
    const netCents = data.netCents ?? current.netCents;
    const vatCents = data.vatCents ?? current.vatCents;
    const totalCents = resolveTotal(netCents, vatCents, data.totalCents);
    const nextDate = data.date ?? current.date;
    await assertPeriodOpen(nextDate, tx);
    const [expense] = await tx
      .update(expenses)
      .set({
        date: nextDate,
        vendor: data.vendor ?? current.vendor,
        description: data.description ?? current.description,
        category: data.category ?? current.category,
        documentNumber: data.documentNumber === undefined ? current.documentNumber : data.documentNumber || null,
        netCents,
        vatCents,
        totalCents,
        vendorCountry: data.vendorCountry === undefined ? current.vendorCountry : data.vendorCountry,
      })
      .where(eq(expenses.id, id))
      .returning();
    if (!expense) throw new DomainError("expense_not_found", "Ausgabe nicht gefunden", { expenseId: id });
    const before = snapshot(current);
    const after = snapshot(expense);
    if (JSON.stringify(before) === JSON.stringify(after)) return expense;
    const [revision] = await tx
      .insert(expenseRevisions)
      .values({ expenseId: id, action: "update", changedBy: change.actorId ?? null, before, after, reason: change.reason })
      .returning({ id: expenseRevisions.id });
    if (ledgerRelevantChange(current, expense)) {
      await reverseActiveEntries(tx, id, `Aenderung der Ausgabe: ${change.reason}`);
      await postLedgerEntry(ledgerValues(expense, `${expenseDedupeKey(id)}:rev:${revision?.id ?? randomUUID()}`), tx);
    }
    return expense;
  });
}

/**
 * Loescht eine Ausgabe. Begruendung ist Pflicht. Die eigenen Journalbuchungen bleiben erhalten und werden per
 * Gegenbuchung storniert; die Historie (expense_revisions, action "delete") bleibt bestehen.
 */
export async function deleteExpense(expenseId: string, meta: ExpenseChangeMeta): Promise<void> {
  const id = parseInput(uuidSchema, expenseId);
  const change = parseInput(changeMetaSchema, meta);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update");
    if (!current) throw new DomainError("expense_not_found", "Ausgabe nicht gefunden", { expenseId: id });
    await assertPeriodOpen(current.date, tx);
    await reverseActiveEntries(tx, id, `Ausgabe geloescht: ${change.reason}`);
    await tx
      .insert(expenseRevisions)
      .values({ expenseId: id, action: "delete", changedBy: change.actorId ?? null, before: snapshot(current), after: null, reason: change.reason });
    await tx.delete(expenses).where(eq(expenses.id, id));
  });
}

/** Eine Ausgabe per ID (oder null). */
export async function getExpense(expenseId: string): Promise<Expense | null> {
  const parsed = uuidSchema.safeParse(expenseId);
  if (!parsed.success) return null;
  const db = await getDb();
  const [row] = await db.select().from(expenses).where(eq(expenses.id, parsed.data));
  return row ?? null;
}

export type ExpenseRevision = typeof expenseRevisions.$inferSelect;

/** Aenderungshistorie einer Ausgabe, neueste zuerst (bleibt auch nach dem Loeschen erhalten). */
export async function listExpenseRevisions(expenseId: string): Promise<ExpenseRevision[]> {
  const id = parseInput(uuidSchema, expenseId);
  const db = await getDb();
  return db
    .select()
    .from(expenseRevisions)
    .where(eq(expenseRevisions.expenseId, id))
    .orderBy(desc(expenseRevisions.createdAt), desc(expenseRevisions.id));
}

const listExpensesSchema = z
  .object({
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    category: z.string().trim().min(1).optional(),
    search: z.string().trim().min(1).max(100).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(200).default(50),
  })
  .prefault({});

export type ListExpensesQuery = z.input<typeof listExpensesSchema>;

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (m) => `\\${m}`);

export async function listExpenses(
  query?: ListExpensesQuery,
): Promise<{ items: Expense[]; total: number; totalCents: number; page: number; pageSize: number }> {
  const q = parseInput(listExpensesSchema, query);
  const conditions: SQL[] = [];
  if (q.from) conditions.push(gte(expenses.date, q.from));
  if (q.to) conditions.push(lte(expenses.date, q.to));
  if (q.category) conditions.push(eq(expenses.category, q.category));
  if (q.search) {
    const pattern = `%${escapeLike(q.search)}%`;
    const match = or(ilike(expenses.vendor, pattern), ilike(expenses.description, pattern), ilike(expenses.documentNumber, pattern));
    if (match) conditions.push(match);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const db = await getDb();
  const all = await db.select({ totalCents: expenses.totalCents }).from(expenses).where(where);
  const items = await db
    .select()
    .from(expenses)
    .where(where)
    .orderBy(desc(expenses.date), desc(expenses.createdAt), desc(expenses.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return {
    items,
    total: all.length,
    totalCents: all.reduce((sum, row) => sum + row.totalCents, 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}
