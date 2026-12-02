import "server-only";
import { and, eq, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { carts, jobs, stripeEvents } from "@/db/schema";

const DAY_MS = 24 * 60 * 60 * 1000;

export type CleanupResult = {
  sessions: number;
  authTokens: number;
  rateLimits: number;
  carts: number;
  jobs: number;
  stripeEvents: number;
};

type AuthCleanup = { cleanupExpiredAuthData(now?: Date): Promise<{ sessions: number; authTokens: number; rateLimits: number }> };

/**
 * Loescht abgelaufene bzw. nicht mehr benoetigte technische Daten.
 * Jeder Schritt ist fuer sich idempotent; es werden keine Geschaeftsdaten angefasst.
 * Sitzungen, Einmal-Tokens und Rate-Limit-Fenster raeumt das auth-Modul auf (eine Implementierung).
 */
export async function runCleanup(now: Date = new Date()): Promise<CleanupResult> {
  const db = await getDb();
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);

  // Spaet geladen: das auth-Modul reiht selbst Jobs ein und importiert dafuer "@/server/jobs".
  const auth: AuthCleanup = await import("@/server/auth");
  const authResult = await auth.cleanupExpiredAuthData(now);

  // Verwaiste Warenkoerbe (Positionen werden per Fremdschluessel mitgeloescht).
  const staleCarts = await db.delete(carts).where(lt(carts.updatedAt, daysAgo(30))).returning({ id: carts.id });
  const doneJobs = await db
    .delete(jobs)
    .where(and(eq(jobs.status, "done"), lt(jobs.finishedAt, daysAgo(30))))
    .returning({ id: jobs.id });
  const oldEvents = await db.delete(stripeEvents).where(lt(stripeEvents.createdAt, daysAgo(90))).returning({ id: stripeEvents.id });

  return {
    sessions: authResult.sessions,
    authTokens: authResult.authTokens,
    rateLimits: authResult.rateLimits,
    carts: staleCarts.length,
    jobs: doneJobs.length,
    stripeEvents: oldEvents.length,
  };
}
