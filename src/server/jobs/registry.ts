import "server-only";
import type { ExtensionJobType, JobPayloads, JobType } from "@/server/contracts";
import { EXTENSION_JOB_MODULES, isCoreJobType } from "./payloads";

/**
 * Registry fuer Job-Handler und wiederkehrende Aufgaben der Fachmodule (NEXORA 1.0).
 *
 * Ein Fachmodul registriert seine Handler beim Laden (oberste Ebene seiner index.ts bzw. einer davon
 * importierten Datei):
 *
 *   import { registerJobHandler, registerRecurringTask } from "@/server/jobs/registry";
 *   registerJobHandler("pricing.reprice", async (payload, ctx) => { await repriceAll(payload); });
 *   registerRecurringTask("pricing.nightly", async (now) => {
 *     await enqueueJob("pricing.reprice", {}, { dedupeKey: `pricing.reprice:${now.toISOString().slice(0, 10)}` });
 *   });
 *
 * Damit Worker und Cron das Modul laden, traegt das Modul seine Zeile in ./extensions.ts ein.
 * Fehlt ein Handler, schlaegt der Job mit "job_handler_missing" fehl (dauerhaft, Status dead, admin_alert).
 */

export type JobContext = { jobId: string; attempt: number };
export type JobHandler<T extends JobType> = (payload: JobPayloads[T], ctx: JobContext) => Promise<void>;
/** Wiederkehrende Aufgabe: wird von scheduleRecurring() (jede Minute) aufgerufen und reiht idempotent Jobs ein. */
export type RecurringTask = (now: Date) => Promise<unknown>;

type Registry = {
  handlers: Map<string, JobHandler<ExtensionJobType>>;
  recurring: Map<string, RecurringTask>;
};

// Ueber globalThis, damit Hot Reload und doppelt geladene Modulinstanzen dieselbe Registry teilen.
const g = globalThis as unknown as { __nexoraJobRegistry?: Registry };
const registry: Registry = (g.__nexoraJobRegistry ??= { handlers: new Map(), recurring: new Map() });

/**
 * Registriert den Handler eines Erweiterungs-Jobtyps. Ein erneuter Aufruf ersetzt den Handler (Hot Reload).
 * Eingebaute Jobtypen (handlers.ts) koennen nicht ueberschrieben werden.
 */
export function registerJobHandler<T extends ExtensionJobType>(type: T, handler: JobHandler<T>): void {
  if (isCoreJobType(type)) throw new Error(`Jobtyp ${type} hat einen eingebauten Handler und kann nicht registriert werden.`);
  if (!(type in EXTENSION_JOB_MODULES)) throw new Error(`Unbekannter Jobtyp: ${String(type)}`);
  registry.handlers.set(type, handler as unknown as JobHandler<ExtensionJobType>);
}

export function getJobHandler<T extends ExtensionJobType>(type: T): JobHandler<T> | null {
  return (registry.handlers.get(type) as unknown as JobHandler<T> | undefined) ?? null;
}

/** Registriert eine wiederkehrende Aufgabe unter einem eindeutigen Namen (z. B. "control.daily_check"). */
export function registerRecurringTask(name: string, task: RecurringTask): void {
  if (!/^[a-z][a-z0-9_.-]{1,80}$/.test(name)) throw new Error(`Ungueltiger Name fuer eine wiederkehrende Aufgabe: ${name}`);
  registry.recurring.set(name, task);
}

export function listRecurringTasks(): { name: string; task: RecurringTask }[] {
  return [...registry.recurring.entries()].map(([name, task]) => ({ name, task }));
}

/** Erweiterungs-Jobtypen mit registriertem Handler. */
export function listRegisteredJobTypes(): ExtensionJobType[] {
  return [...registry.handlers.keys()] as ExtensionJobType[];
}

/** Erweiterungs-Jobtypen ohne Handler, mit dem zustaendigen Modul (z. B. fuer den Systemstatus). */
export function listMissingJobHandlers(): { type: ExtensionJobType; module: string }[] {
  return (Object.entries(EXTENSION_JOB_MODULES) as [ExtensionJobType, string][])
    .filter(([type]) => !registry.handlers.has(type))
    .map(([type, module]) => ({ type, module }));
}

/** Nur fuer Tests. */
export function resetJobRegistryForTesting(): void {
  registry.handlers.clear();
  registry.recurring.clear();
}
