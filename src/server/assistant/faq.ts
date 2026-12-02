import "server-only";
import { and, asc, eq, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { faqEntries } from "@/db/schema";
import { DomainError } from "@/server/contracts";

/** Sprachen der Wissensbasis = Antwortsprachen des Assistenten (fr/es antworten auf Englisch). */
export const FAQ_LOCALES = ["it", "de", "en"] as const;
export type FaqLocale = (typeof FAQ_LOCALES)[number];

export type FaqEntry = typeof faqEntries.$inferSelect;

const keywordsSchema = z
  .array(z.string().trim().min(2).max(60))
  .max(30)
  .transform((list) => [...new Set(list.map((k) => k.toLowerCase()))]);

const inputSchema = z.object({
  locale: z.enum(FAQ_LOCALES),
  question: z.string().trim().min(5).max(300),
  answer: z.string().trim().min(5).max(4000),
  keywords: keywordsSchema.default([]),
  position: z.number().int().min(0).max(10_000).default(0),
  active: z.boolean().default(true),
});
export type FaqInput = z.input<typeof inputSchema>;

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DomainError("validation", result.error.message);
  return result.data;
}

/** Schluesselwoerter aus einer Freitextzeile ("versand, lieferzeit; dauer"). */
export function parseKeywordList(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((k) => k.trim())
    .filter((k) => k.length >= 2)
    .slice(0, 30);
}

export async function listFaqEntries(query: { locale?: FaqLocale; includeInactive?: boolean } = {}): Promise<FaqEntry[]> {
  const filters: SQL[] = [];
  if (query.locale) filters.push(eq(faqEntries.locale, query.locale));
  if (!query.includeInactive) filters.push(eq(faqEntries.active, true));
  const db = await getDb();
  return db
    .select()
    .from(faqEntries)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(asc(faqEntries.locale), asc(faqEntries.position), asc(faqEntries.createdAt));
}

export async function getFaqEntry(id: string): Promise<FaqEntry | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const db = await getDb();
  return (await db.select().from(faqEntries).where(eq(faqEntries.id, id)).limit(1))[0] ?? null;
}

export async function createFaqEntry(raw: FaqInput): Promise<FaqEntry> {
  const input = parse(inputSchema, raw);
  const db = await getDb();
  const [row] = await db.insert(faqEntries).values(input).returning();
  if (!row) throw new Error("FAQ-Eintrag konnte nicht angelegt werden");
  return row;
}

export async function updateFaqEntry(id: string, raw: FaqInput): Promise<FaqEntry> {
  const entryId = parse(z.uuid(), id);
  const input = parse(inputSchema, raw);
  const db = await getDb();
  const [row] = await db
    .update(faqEntries)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(faqEntries.id, entryId))
    .returning();
  if (!row) throw new DomainError("not_found", "FAQ-Eintrag nicht gefunden");
  return row;
}

export async function setFaqEntryActive(id: string, active: boolean): Promise<void> {
  const entryId = parse(z.uuid(), id);
  const db = await getDb();
  const rows = await db.update(faqEntries).set({ active, updatedAt: new Date() }).where(eq(faqEntries.id, entryId)).returning({ id: faqEntries.id });
  if (rows.length === 0) throw new DomainError("not_found", "FAQ-Eintrag nicht gefunden");
}

/** Endgueltig loeschen (Inhalte pflegt der Betreiber; Tickets verweisen nicht darauf). */
export async function deleteFaqEntry(id: string): Promise<void> {
  const entryId = parse(z.uuid(), id);
  const db = await getDb();
  const rows = await db.delete(faqEntries).where(eq(faqEntries.id, entryId)).returning({ id: faqEntries.id });
  if (rows.length === 0) throw new DomainError("not_found", "FAQ-Eintrag nicht gefunden");
}
