import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { settings as settingsTable } from "@/db/schema";

/**
 * Herzschlag von Worker und Cron in der Tabelle settings (Schluessel "ops.heartbeat").
 * Der Worker schreibt bei jeder Einplanungsrunde (jede Minute); der Endpunkt /api/cron ueber die
 * wiederkehrende Aufgabe "ops.heartbeat". Der Systemstatus erkennt daran, ob Jobs verarbeitet werden.
 */
export const HEARTBEAT_KEY = "ops.heartbeat";
/** Nach so langer Stille gilt die Verarbeitung als ausgefallen (Worker plant jede Minute ein). */
export const HEARTBEAT_STALE_MS = 5 * 60 * 1000;

export type HeartbeatSource = "worker" | "scheduler";

const entrySchema = z.object({ at: z.string(), id: z.string().max(200).nullable().default(null) });
const valueSchema = z
  .object({
    worker: entrySchema.nullable().default(null),
    scheduler: entrySchema.nullable().default(null),
  })
  .prefault({});

export type HeartbeatEntry = { at: Date; id: string | null };
export type Heartbeats = { worker: HeartbeatEntry | null; scheduler: HeartbeatEntry | null };

function toEntry(raw: z.infer<typeof entrySchema> | null): HeartbeatEntry | null {
  if (!raw) return null;
  const at = new Date(raw.at);
  return Number.isNaN(at.getTime()) ? null : { at, id: raw.id };
}

export async function readHeartbeats(): Promise<Heartbeats> {
  const db = await getDb();
  const row = (await db.select().from(settingsTable).where(eq(settingsTable.key, HEARTBEAT_KEY)).limit(1))[0];
  const parsed = valueSchema.safeParse(row?.value ?? {});
  const value = parsed.success ? parsed.data : { worker: null, scheduler: null };
  return { worker: toEntry(value.worker), scheduler: toEntry(value.scheduler) };
}

/** Schreibt den Herzschlag einer Quelle. Wirft nie (ein fehlender Herzschlag wird im Systemstatus sichtbar). */
export async function recordHeartbeat(source: HeartbeatSource, id: string | null = null, now: Date = new Date()): Promise<void> {
  try {
    const current = await readHeartbeats();
    const next = {
      worker: current.worker ? { at: current.worker.at.toISOString(), id: current.worker.id } : null,
      scheduler: current.scheduler ? { at: current.scheduler.at.toISOString(), id: current.scheduler.id } : null,
      [source]: { at: now.toISOString(), id: id ? id.slice(0, 200) : null },
    };
    const db = await getDb();
    await db
      .insert(settingsTable)
      .values({ key: HEARTBEAT_KEY, value: next })
      .onConflictDoUpdate({ target: settingsTable.key, set: { value: next, updatedAt: now } });
  } catch (error) {
    console.error(
      JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "heartbeat_failed", source, error: error instanceof Error ? error.message : String(error) }),
    );
  }
}

/** Juengster Herzschlag (Worker oder Cron) und ob er frisch ist. */
export function latestHeartbeat(beats: Heartbeats, now: Date = new Date()): { at: Date | null; source: HeartbeatSource | null; fresh: boolean } {
  const candidates = (["worker", "scheduler"] as const)
    .map((source) => ({ source, entry: beats[source] }))
    .filter((c): c is { source: HeartbeatSource; entry: HeartbeatEntry } => c.entry !== null)
    .sort((a, b) => b.entry.at.getTime() - a.entry.at.getTime());
  const top = candidates[0];
  if (!top) return { at: null, source: null, fresh: false };
  return { at: top.entry.at, source: top.source, fresh: now.getTime() - top.entry.at.getTime() <= HEARTBEAT_STALE_MS };
}
