import "server-only";
import { lt, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { rateLimits } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { parseInput } from "./shared";

const rateLimitSchema = z.object({
  key: z.string().min(1).max(300),
  limit: z.number().int().min(1).max(1_000_000),
  // Hoechstens ein Tag: der Aufraeumjob loescht Fenster, die aelter als zwei Tage sind.
  windowSeconds: z.number().int().min(1).max(24 * 3600),
});

/**
 * Festes Zeitfenster je Schluessel. Der Zaehler wird atomar erhoeht
 * (INSERT ... ON CONFLICT DO UPDATE ... RETURNING), gleichzeitige Anfragen zaehlen korrekt.
 * Wirft DomainError("rate_limited", ..., { retryAfterSeconds }).
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  const input = parseInput(rateLimitSchema, { key, limit, windowSeconds });
  const windowMs = input.windowSeconds * 1000;
  const nowMs = Date.now();
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const db = await getDb();
  const rows = await db
    .insert(rateLimits)
    .values({ key: input.key, windowStart: new Date(windowStartMs), count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  const count = rows[0]?.count ?? 1;
  if (count > input.limit) {
    throw new DomainError("rate_limited", "Zu viele Anfragen. Bitte spaeter erneut versuchen.", {
      retryAfterSeconds: Math.max(1, Math.ceil((windowStartMs + windowMs - nowMs) / 1000)),
    });
  }
}

/** Entfernt abgelaufene Zaehlerfenster (Aufraeumjob). */
export async function purgeRateLimits(olderThan: Date): Promise<number> {
  const db = await getDb();
  const rows = await db.delete(rateLimits).where(lt(rateLimits.windowStart, olderThan)).returning({ key: rateLimits.key });
  return rows.length;
}
