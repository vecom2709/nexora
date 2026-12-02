import "server-only";
import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { taxDeadlines } from "@/db/schema";
import { writeAudit } from "@/server/auth/audit";
import { DomainError, type TaxCenterModule, type TaxDeadlineView } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { buildDeadlines } from "./calendar";
import { getTaxCenterConfig } from "./config";

export type ActorRef = { id: string; email?: string | null; ip?: string | null };

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const yearSchema = z.number().int().min(2000).max(2200);

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DomainError("invalid_input", z.prettifyError(result.error), { issues: result.error.issues });
  return result.data;
}

/**
 * Legt die Fristen eines Jahres idempotent an (dedupe_key). Bereits vorhandene Fristen (auch mit geaendertem
 * Status oder Notiz) bleiben unveraendert. Liefert die Zahl neu angelegter Fristen.
 */
export async function generateDeadlines(year: number): Promise<{ created: number; total: number }> {
  const y = parse(yearSchema, year);
  const settings = await getSettings();
  const config = await getTaxCenterConfig();
  const specs = buildDeadlines(y, {
    regime: settings.tax.regime,
    ossRegistered: settings.tax.ossRegistered,
    ivaPeriodicity: config.ivaPeriodicity,
    crossBorderReporting: config.crossBorderReporting,
    inpsReduction35: config.inpsReduction35,
  });
  if (specs.length === 0) return { created: 0, total: 0 };
  const db = await getDb();
  const inserted = await db
    .insert(taxDeadlines)
    .values(specs.map((s) => ({ dueDate: s.dueDate, kind: s.kind, title: s.title, description: s.description, dedupeKey: s.dedupeKey })))
    .onConflictDoNothing()
    .returning({ id: taxDeadlines.id });
  return { created: inserted.length, total: specs.length };
}

function toView(row: typeof taxDeadlines.$inferSelect): TaxDeadlineView {
  return {
    id: row.id,
    dueDate: row.dueDate,
    kind: row.kind,
    title: row.title,
    description: row.description,
    status: row.status,
    amountEstimateCents: row.amountEstimateCents,
    notes: row.notes,
  };
}

const listSchema = z
  .object({
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    status: z.enum(["open", "prepared", "paid", "skipped"]).optional(),
  })
  .prefault({});

/** Erzeugt fehlende Fristen der betroffenen Jahre (Standard: laufendes und naechstes Jahr) und listet sie nach Faelligkeit. */
export const listDeadlines: TaxCenterModule["listDeadlines"] = async (query) => {
  const q = parse(listSchema, query);
  const thisYear = new Date().getUTCFullYear();
  const fromYear = q.from ? Number(q.from.slice(0, 4)) : thisYear;
  const toYear = q.to ? Number(q.to.slice(0, 4)) : thisYear + 1;
  if (toYear < fromYear) throw new DomainError("invalid_period", "from liegt nach to");
  for (let y = fromYear; y <= Math.min(toYear, fromYear + 5); y++) await generateDeadlines(y);
  const conditions: SQL[] = [];
  if (q.from) conditions.push(gte(taxDeadlines.dueDate, q.from));
  if (q.to) conditions.push(lte(taxDeadlines.dueDate, q.to));
  if (q.status) conditions.push(eq(taxDeadlines.status, q.status));
  const db = await getDb();
  const rows = await db
    .select()
    .from(taxDeadlines)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(taxDeadlines.dueDate), asc(taxDeadlines.kind));
  return rows.map(toView);
};

const updateSchema = z.object({
  id: z.uuid(),
  status: z.enum(["open", "prepared", "paid", "skipped"]),
  notes: z.string().trim().max(1000).nullish(),
});

/**
 * Status einer Frist von Hand setzen (z. B. "paid", nachdem extern gezahlt wurde, oder "skipped", wenn die Frist
 * nicht zutrifft). Es wird nichts gezahlt oder uebermittelt. Aufrufer prueft tax.prepare.
 */
export async function updateDeadlineStatus(input: z.input<typeof updateSchema>, actor: ActorRef): Promise<TaxDeadlineView> {
  const data = parse(updateSchema, input);
  const actorId = parse(z.uuid(), actor.id);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(taxDeadlines).where(eq(taxDeadlines.id, data.id)).for("update");
    if (!current) throw new DomainError("not_found", "Frist nicht gefunden", { id: data.id });
    const [row] = await tx
      .update(taxDeadlines)
      .set({ status: data.status, notes: data.notes === undefined ? current.notes : data.notes, updatedAt: new Date() })
      .where(eq(taxDeadlines.id, data.id))
      .returning();
    if (!row) throw new DomainError("not_found", "Frist nicht gefunden", { id: data.id });
    await writeAudit(
      {
        action: "tax.deadline.updated",
        entity: "tax_deadline",
        entityId: row.id,
        data: { kind: row.kind, dueDate: row.dueDate, from: current.status, to: row.status, notes: row.notes },
        actorId,
        actorEmail: actor.email ?? null,
        ip: actor.ip ?? null,
      },
      tx,
    );
    return toView(row);
  });
}
