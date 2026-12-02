import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { isLocale, type Locale } from "@/lib/countries";

/**
 * Sprache einer Bestellung: Hat der angemeldete Kunde im Kundenportal ausdruecklich eine Shop-Sprache gewaehlt
 * (users.preferred_locale), gilt diese fuer Bestaetigung, Belege und Mails; sonst die Sprache der Kasse.
 */
export async function resolveCustomerLocale(userId: string | null | undefined, fallback: Locale): Promise<Locale> {
  const id = z.uuid().safeParse(userId);
  if (!id.success) return fallback;
  const db = await getDb();
  const row = (await db.select({ preferredLocale: users.preferredLocale }).from(users).where(eq(users.id, id.data)).limit(1))[0];
  const preferred = row?.preferredLocale ?? null;
  return preferred && isLocale(preferred) ? preferred : fallback;
}
