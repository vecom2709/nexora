import "server-only";
import { and, eq, gte, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { invoices } from "@/db/schema";
import { quarterKey, parseInput, romeDate } from "./shared";

/**
 * Imposta di bollo auf elektronische Rechnungen (Dokumente mit FatturaPA-XML) eines Quartals.
 * Grundlage fuer die quartalsweise Zahlung per F24 (Codici tributo 2521-2524). Nur Summe der Dokumente;
 * ob die Zahlung wegen der Kleinbetragsregel verschoben werden darf, entscheidet der Commercialista.
 */
export async function getEInvoiceBollo(year: number, quarter: number): Promise<{ year: number; quarter: number; bolloCents: number; documents: number }> {
  const q = parseInput(z.object({ year: z.number().int().min(2000).max(2200), quarter: z.number().int().min(1).max(4) }), { year, quarter });
  const db = await getDb();
  const rows = await db
    .select({ bolloCents: invoices.bolloCents, issuedAt: invoices.issuedAt })
    .from(invoices)
    .where(and(eq(invoices.year, q.year), gte(invoices.bolloCents, 1), isNotNull(invoices.fatturapaXml)));
  const key = `${q.year}-Q${q.quarter}`;
  const inQuarter = rows.filter((r) => quarterKey(romeDate(r.issuedAt)) === key);
  return { year: q.year, quarter: q.quarter, bolloCents: inQuarter.reduce((s, r) => s + r.bolloCents, 0), documents: inQuarter.length };
}
