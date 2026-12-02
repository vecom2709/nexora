import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { f24Drafts, type F24Line } from "@/db/schema";

/**
 * Bereits extern gezahlte F24-Zeilen (Entwuerfe mit Status paid_externally). Ohne Abhaengigkeit zur Buchhaltung,
 * damit auch der Cashflow sie lesen kann.
 */

/** Codici tributo der Einkommensteuer (Saldo + Acconti), beide Regime. */
export const INCOME_TAX_CODES = ["1790", "1791", "1792", "4033", "4034", "4001"] as const;
/** INPS-Causali (Fixbeitraege, Beitraege ueber dem Minimale). */
export const INPS_CODES = ["CF", "CP"] as const;

/** Summe (Soll - Haben) der Zeilen zu Codes und Bezugsjahr. */
export function sumF24Lines(drafts: { lines: F24Line[] }[], codes: readonly string[], referenceYear: number): number {
  let sum = 0;
  for (const draft of drafts) {
    for (const line of draft.lines) {
      if (codes.includes(line.taxCode) && line.referenceYear === String(referenceYear)) sum += line.debitCents - line.creditCents;
    }
  }
  return sum;
}

export async function loadPaidF24Drafts(): Promise<{ lines: F24Line[] }[]> {
  const db = await getDb();
  return db.select({ lines: f24Drafts.lines }).from(f24Drafts).where(eq(f24Drafts.status, "paid_externally"));
}

/** Summe bereits extern gezahlter Zeilen (Status paid_externally) zu Codes und Bezugsjahr. */
export async function paidF24Lines(codes: readonly string[], referenceYear: number): Promise<number> {
  return sumF24Lines(await loadPaidF24Drafts(), codes, referenceYear);
}

/**
 * Fuer das Bezugsjahr extern gezahlte Einkommensteuer (Saldo + Acconti) und INPS-Beitraege. IVA, Bollo und Saldi
 * anderer Bezugsjahre sind nicht enthalten.
 */
export async function paidF24ForYear(referenceYear: number): Promise<{ incomeTaxCents: number; inpsCents: number }> {
  const drafts = await loadPaidF24Drafts();
  return { incomeTaxCents: sumF24Lines(drafts, INCOME_TAX_CODES, referenceYear), inpsCents: sumF24Lines(drafts, INPS_CODES, referenceYear) };
}
