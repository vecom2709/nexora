import "server-only";
import { and, count, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { errorEvents } from "@/db/schema";
import { DomainError, type ErrorEventView, type OpsModule, type Paginated } from "@/server/contracts";
import { computeFingerprint, describeThrown, normalizeSource, scrubContext, scrubMessage, scrubStack } from "./fingerprint";

/**
 * Fehlerprotokoll ohne Fremddienst (Tabelle error_events).
 *
 * - Gleicher Fingerprint (Quelle + normalisierte Nachricht + Stack-Kopf) = eine Zeile, Zaehler +1.
 * - Ein als erledigt markierter Fehler, der erneut auftritt, wird wieder geoeffnet.
 * - Kontext, Nachricht und Stack werden vor dem Speichern entschaerft (keine Secrets, keine E-Mail-Adressen).
 * - captureError wirft nie: Scheitert die Datenbank, steht der Fehler als JSON-Zeile im Prozessprotokoll.
 */

export type ErrorLevel = ErrorEventView["level"];
export const ERROR_LEVELS = ["warning", "error", "fatal"] as const satisfies readonly ErrorLevel[];

type CaptureInput = Parameters<OpsModule["captureError"]>[0];

function logFallback(input: { source: string; message: string; fingerprint?: string }, reason: unknown): void {
  try {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "error_capture_failed",
        source: input.source,
        fingerprint: input.fingerprint ?? null,
        message: input.message.slice(0, 500),
        reason: reason instanceof Error ? reason.message.slice(0, 300) : String(reason).slice(0, 300),
      }),
    );
  } catch {
    // Protokollieren darf nie selbst einen Fehler ausloesen.
  }
}

/** Fehler erfassen (gleicher Fingerprint = Zaehler +1). Entfernt Secrets aus Kontext/Stack. Wirft nie. */
export async function captureError(input: CaptureInput): Promise<void> {
  let fingerprint: string | undefined;
  try {
    const source = normalizeSource(typeof input?.source === "string" ? input.source : "unknown");
    const level: ErrorLevel = ERROR_LEVELS.includes(input?.level as ErrorLevel) ? (input.level as ErrorLevel) : "error";
    const message = scrubMessage(typeof input?.message === "string" ? input.message : String(input?.message ?? ""));
    const stack = scrubStack(typeof input?.stack === "string" ? input.stack : null);
    const context = scrubContext(input?.context ?? null);
    fingerprint = computeFingerprint(source, message, stack);
    const now = new Date();
    const db = await getDb();
    await db
      .insert(errorEvents)
      .values({ fingerprint, level, source, message, stack, context, count: 1, firstSeenAt: now, lastSeenAt: now })
      .onConflictDoUpdate({
        target: errorEvents.fingerprint,
        set: {
          count: sql`${errorEvents.count} + 1`,
          lastSeenAt: now,
          // Schwerere Stufe bleibt erhalten (warning < error < fatal).
          level: sql`case when ${errorEvents.level} = 'fatal' or excluded.level = 'fatal' then 'fatal'::error_level
                          when ${errorEvents.level} = 'error' or excluded.level = 'error' then 'error'::error_level
                          else 'warning'::error_level end`,
          message,
          stack,
          context,
          // Wieder aufgetreten: erneut offen.
          resolvedAt: null,
          resolvedBy: null,
        },
      });
  } catch (error) {
    logFallback({ source: String(input?.source ?? "unknown"), message: String(input?.message ?? ""), fingerprint }, error);
  }
}

/** Bequemer Aufruf mit einem geworfenen Wert (Error, String, Objekt). Wirft nie. */
export async function captureException(
  source: string,
  error: unknown,
  context?: Record<string, unknown>,
  level: ErrorLevel = "error",
): Promise<void> {
  try {
    const { message, stack, name } = describeThrown(error);
    const code = error instanceof DomainError ? error.code : null;
    const merged: Record<string, unknown> = { ...(context ?? {}) };
    if (name && name !== "Error") merged.errorName = name;
    if (code) merged.code = code;
    await captureError({ source, level, message, stack, context: merged });
  } catch (err) {
    logFallback({ source, message: "captureException" }, err);
  }
}

function toView(row: typeof errorEvents.$inferSelect): ErrorEventView {
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    level: row.level,
    source: row.source,
    message: row.message,
    stack: row.stack,
    context: row.context ?? null,
    count: row.count,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    resolvedAt: row.resolvedAt,
  };
}

const listSchema = z
  .object({
    resolved: z.boolean().optional(),
    source: z.string().trim().min(1).max(40).optional(),
    page: z.number().int().min(1).max(100_000).default(1),
    pageSize: z.number().int().min(1).max(200).default(50),
  })
  .prefault({});

/** Gruppierte Fehler, zuletzt aufgetretene zuerst. Prueft keine Berechtigung (Aufrufer: system.read). */
export async function listErrors(query?: Parameters<OpsModule["listErrors"]>[0]): Promise<Paginated<ErrorEventView>> {
  const parsed = listSchema.safeParse(query ?? {});
  if (!parsed.success) throw new DomainError("invalid_input", "Ungueltiger Filter fuer das Fehlerprotokoll.");
  const q = parsed.data;
  const filters: SQL[] = [];
  if (q.resolved === true) filters.push(isNotNull(errorEvents.resolvedAt));
  if (q.resolved === false) filters.push(isNull(errorEvents.resolvedAt));
  if (q.source) filters.push(eq(errorEvents.source, normalizeSource(q.source)));
  const where = filters.length > 0 ? and(...filters) : undefined;
  const db = await getDb();
  const [total] = await db.select({ n: count() }).from(errorEvents).where(where);
  const rows = await db
    .select()
    .from(errorEvents)
    .where(where)
    .orderBy(desc(errorEvents.lastSeenAt), desc(errorEvents.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return { items: rows.map(toView), total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getErrorEvent(id: string): Promise<ErrorEventView | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const db = await getDb();
  const row = (await db.select().from(errorEvents).where(eq(errorEvents.id, id)).limit(1))[0];
  return row ? toView(row) : null;
}

/** Quellen mit Anzahl offener Gruppen (Filter der Verwaltung). */
export async function listErrorSources(): Promise<{ source: string; open: number; total: number }[]> {
  const db = await getDb();
  const rows = await db
    .select({
      source: errorEvents.source,
      total: count(),
      open: sql<number>`count(*) filter (where ${errorEvents.resolvedAt} is null)::int`,
    })
    .from(errorEvents)
    .groupBy(errorEvents.source)
    .orderBy(errorEvents.source);
  return rows.map((r) => ({ source: r.source, open: Number(r.open), total: r.total }));
}

export async function countUnresolvedErrors(): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(errorEvents).where(isNull(errorEvents.resolvedAt));
  return row?.n ?? 0;
}

/**
 * Markiert eine Fehlergruppe als erledigt (bzw. mit reopen wieder als offen). Liefert den alten Zustand fuer
 * das Audit-Protokoll. Prueft keine Berechtigung. Wirft DomainError("not_found").
 */
export async function setErrorResolved(id: string, resolved: boolean, actorId: string | null): Promise<{ id: string; fingerprint: string; wasResolved: boolean }> {
  if (!z.uuid().safeParse(id).success) throw new DomainError("not_found", "Fehlereintrag nicht gefunden.");
  const db = await getDb();
  return db.transaction(async (tx) => {
    const row = (await tx.select().from(errorEvents).where(eq(errorEvents.id, id)).limit(1).for("update"))[0];
    if (!row) throw new DomainError("not_found", "Fehlereintrag nicht gefunden.");
    await tx
      .update(errorEvents)
      .set(resolved ? { resolvedAt: new Date(), resolvedBy: actorId } : { resolvedAt: null, resolvedBy: null })
      .where(eq(errorEvents.id, id));
    return { id: row.id, fingerprint: row.fingerprint, wasResolved: row.resolvedAt !== null };
  });
}

/** Alle offenen Gruppen einer Quelle (oder alle) als erledigt markieren. Liefert die Anzahl. */
export async function resolveAllErrors(actorId: string | null, source?: string): Promise<number> {
  const db = await getDb();
  const filters: SQL[] = [isNull(errorEvents.resolvedAt)];
  if (source) filters.push(eq(errorEvents.source, normalizeSource(source)));
  const rows = await db
    .update(errorEvents)
    .set({ resolvedAt: new Date(), resolvedBy: actorId })
    .where(and(...filters))
    .returning({ id: errorEvents.id });
  return rows.length;
}
