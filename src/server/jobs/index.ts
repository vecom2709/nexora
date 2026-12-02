import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, lt, lte, min, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { jobs, orders } from "@/db/schema";
import { DomainError, type ExtensionJobType, type JobPayloads, type JobType, type JobsModule } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { describeErrorSafely, sanitizeErrorText } from "@/server/shared/sanitize";
import { enqueueOptionsSchema, EXTENSION_JOB_MODULES, isCoreJobType, isJobType, JOB_TYPES, payloadSchemas } from "./payloads";

export { JOB_TYPES, CORE_JOB_TYPES, EXTENSION_JOB_MODULES } from "./payloads";
export { loadJobExtensions, listJobExtensionModules, type ExtensionLoadResult } from "./extensions";
export {
  registerJobHandler,
  registerRecurringTask,
  listRegisteredJobTypes,
  listMissingJobHandlers,
  type JobContext,
  type JobHandler,
  type RecurringTask,
} from "./registry";

export type JobRow = typeof jobs.$inferSelect;
export type JobStatus = JobRow["status"];
export const JOB_STATUSES = ["pending", "running", "done", "failed", "dead"] as const satisfies readonly JobStatus[];

/** Backoff: 30 s x 2^n, hoechstens 6 h. */
export const BACKOFF_BASE_MS = 30_000;
export const BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
/**
 * Jobs, deren Sperre (locked_at) seit mehr als 15 min nicht erneuert wurde, gelten als haengengeblieben.
 * Laufende Jobs erneuern ihre Sperre per Heartbeat, sodass auch lang laufende Jobs (z. B. supplier.sync_feed)
 * nicht parallel erneut gestartet werden.
 */
export const STALE_LOCK_MS = 15 * 60 * 1000;
/** Abstand, in dem ein laufender Job seine Sperre erneuert. */
export const HEARTBEAT_INTERVAL_MS = 60 * 1000;
export const MAX_ERROR_LENGTH = 2000;

let heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS;

/** Nur fuer Tests: Heartbeat-Abstand verkuerzen (null = Standard). */
export function setHeartbeatIntervalForTesting(ms: number | null): void {
  heartbeatIntervalMs = ms === null ? HEARTBEAT_INTERVAL_MS : Math.max(1, Math.trunc(ms));
}

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 500;

function log(level: "info" | "error", msg: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}

/* ------------------------------------------------------------------ */
/* Einreihen                                                           */
/* ------------------------------------------------------------------ */

export const enqueueJob: JobsModule["enqueueJob"] = async (type, payload, opts) => {
  if (!isJobType(type)) throw new DomainError("job_type_unknown", `Unbekannter Jobtyp: ${String(type)}`);
  const parsedPayload = payloadSchemas[type].safeParse(payload);
  if (!parsedPayload.success) {
    throw new DomainError("job_payload_invalid", `Ungueltige Nutzdaten fuer ${type}: ${parsedPayload.error.message}`, { type });
  }
  const parsedOpts = enqueueOptionsSchema.safeParse({
    runAt: opts?.runAt,
    dedupeKey: opts?.dedupeKey,
    maxAttempts: opts?.maxAttempts,
  });
  if (!parsedOpts.success) {
    throw new DomainError("job_options_invalid", `Ungueltige Joboptionen fuer ${type}: ${parsedOpts.error.message}`, { type });
  }

  // Mit tx nimmt der Job an der Transaktion des Aufrufers teil (Outbox-Muster).
  const executor = opts?.tx ?? (await getDb());
  await executor
    .insert(jobs)
    .values({
      type,
      payload: parsedPayload.data,
      runAt: parsedOpts.data.runAt ?? new Date(),
      dedupeKey: parsedOpts.data.dedupeKey ?? null,
      ...(parsedOpts.data.maxAttempts !== undefined ? { maxAttempts: parsedOpts.data.maxAttempts } : {}),
    })
    .onConflictDoNothing({ target: jobs.dedupeKey });
};

/* ------------------------------------------------------------------ */
/* Verarbeitung                                                        */
/* ------------------------------------------------------------------ */

/**
 * Wartezeit vor dem naechsten Versuch. `failedAttempts` = Anzahl bisheriger Fehlversuche vor diesem (0 -> 30 s).
 * Jitter (kryptografischer Zufall) verkuerzt um bis zu 20 %, damit gleichzeitig gescheiterte Jobs
 * nicht im Gleichschritt wiederkommen; die Obergrenze von 6 h wird nie ueberschritten.
 */
export function computeBackoffMs(failedAttempts: number): number {
  const n = Math.max(0, Math.min(Math.trunc(failedAttempts), 30));
  const capped = Math.min(BACKOFF_BASE_MS * 2 ** n, BACKOFF_MAX_MS);
  const jitter = randomInt(0, Math.floor(capped / 5) + 1);
  return capped - jitter;
}

/**
 * Fehlertext fuer jobs.last_error und Logzeilen. Abfrageparameter (Drizzle "params: ..."), E-Mail-Adressen,
 * Tokens und Abfrageteile von URLs werden entfernt bzw. maskiert; die Datenbankursache bleibt erhalten.
 */
export function formatJobError(err: unknown): string {
  let text: string;
  if (err instanceof DomainError) text = sanitizeErrorText(err.message === err.code ? err.code : `${err.code}: ${err.message}`);
  else if (err instanceof Error) text = `${err.name}: ${describeErrorSafely(err)}`;
  else text = describeErrorSafely(err);
  return text.length > MAX_ERROR_LENGTH ? text.slice(0, MAX_ERROR_LENGTH) : text;
}

/**
 * Templates, deren Nutzdaten einen Zugangslink mit Token enthalten koennen (Gast-Ticketlink im Kundenservice,
 * Bestaetigungs- bzw. Abmeldelink im Marketing, Einladungslink fuer Verwaltungskonten).
 */
const SENSITIVE_EMAIL_TEMPLATES: readonly string[] = [
  "password_reset",
  "email_verify",
  "staff_invite",
  "service_notification",
  "marketing_confirm",
  "marketing_abandoned_cart",
];

/**
 * Nutzdaten, die nach Abschluss (Erfolg oder endgueltiges Scheitern) nicht in der Tabelle bleiben duerfen:
 * Mails mit Zugangslink behalten nur Template und Sprache. Fuer alle anderen Jobs: undefined (unveraendert).
 */
function redactedPayload(job: Pick<JobRow, "type" | "payload">): Record<string, unknown> | undefined {
  if (job.type !== "email.send") return undefined;
  const payload = job.payload as { template?: unknown; locale?: unknown; entity?: unknown; entityId?: unknown } | null;
  if (typeof payload?.template !== "string" || !SENSITIVE_EMAIL_TEMPLATES.includes(payload.template)) return undefined;
  return {
    template: payload.template,
    locale: payload.locale,
    ...(typeof payload.entity === "string" ? { entity: payload.entity } : {}),
    ...(typeof payload.entityId === "string" ? { entityId: payload.entityId } : {}),
    redacted: true,
  };
}

/** Fehler, bei denen eine Wiederholung nichts aendern kann (unbekannter Typ, kaputte Nutzdaten). */
class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

/**
 * Fachliche Fehler (DomainError), die sich durch Wiederholen nicht beheben: Der Job geht sofort auf dead (mit
 * Alarm an die Verwaltung), statt bis maxAttempts erneut zu scheitern. Der Hinweis sagt, was zu tun ist.
 */
export const PERMANENT_DOMAIN_ERRORS: Readonly<Record<string, string>> = {
  period_locked:
    "Dauerhafter Fehler: Die Buchungsperiode ist gesperrt; eine Wiederholung aendert nichts. Periode unter Buchhaltung pruefen (ggf. entsperren) und den Job danach manuell wiederholen.",
};

/** true, wenn eine Wiederholung des Jobs nichts aendern kann. */
export function isPermanentJobFailure(err: unknown): boolean {
  return err instanceof PermanentJobError || (err instanceof DomainError && Object.hasOwn(PERMANENT_DOMAIN_ERRORS, err.code));
}

/** Fehlertext fuer lastError/Alarm; bei dauerhaften DomainErrors mit Handlungshinweis davor. */
function jobFailureText(err: unknown): string {
  const text = formatJobError(err);
  if (!(err instanceof DomainError) || !Object.hasOwn(PERMANENT_DOMAIN_ERRORS, err.code)) return text;
  const combined = `${PERMANENT_DOMAIN_ERRORS[err.code]} (${text})`;
  return combined.length > MAX_ERROR_LENGTH ? combined.slice(0, MAX_ERROR_LENGTH) : combined;
}

async function dispatch<T extends JobType>(type: T, rawPayload: unknown, ctx: { jobId: string; attempt: number }): Promise<void> {
  const parsed = payloadSchemas[type].safeParse(rawPayload);
  if (!parsed.success) throw new PermanentJobError(`Ungueltige Nutzdaten: ${parsed.error.message}`);
  if (isCoreJobType(type)) {
    const { handlers } = await import("./handlers");
    const handler = handlers[type] as (payload: unknown, context: typeof ctx) => Promise<void>;
    await handler(parsed.data, ctx);
    return;
  }
  // Erweiterungs-Jobtyp: Handler registriert das Fachmodul beim Laden (./registry.ts, ./extensions.ts).
  const extensionType = type as ExtensionJobType;
  const { loadJobExtensions } = await import("./extensions");
  const { getJobHandler } = await import("./registry");
  const loadResult = await loadJobExtensions();
  const handler = getJobHandler(extensionType) as ((payload: unknown, context: typeof ctx) => Promise<void>) | null;
  if (!handler) {
    const owningModule = EXTENSION_JOB_MODULES[extensionType];
    const loadError = loadResult.failed.map((f) => `${f.module}: ${f.error}`).join("; ");
    throw new PermanentJobError(
      `job_handler_missing: Kein Handler fuer ${type} registriert (Modul ${owningModule} nicht in src/server/jobs/extensions.ts eingetragen oder ruft registerJobHandler nicht auf)${loadError ? `. Ladefehler: ${loadError}` : ""}`,
    );
  }
  await handler(parsed.data, ctx);
}

/** Sperrt den naechsten faelligen Job atomar; parallele Worker ueberspringen gesperrte Zeilen. */
async function claimNextJob(workerId: string, now: Date): Promise<JobRow | null> {
  const db = await getDb();
  const next = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.status, "pending"), lte(jobs.runAt, now)))
    .orderBy(asc(jobs.runAt), asc(jobs.createdAt))
    .limit(1)
    .for("update", { skipLocked: true });
  const rows = await db
    .update(jobs)
    .set({ status: "running", lockedAt: now, lockedBy: workerId })
    .where(and(eq(jobs.id, sql`(${next})`), eq(jobs.status, "pending")))
    .returning();
  return rows[0] ?? null;
}

/** Erneuert die Sperre eines laufenden Jobs. false, wenn die Sperre nicht mehr diesem Worker gehoert. */
async function heartbeat(jobId: string, workerId: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(jobs)
    .set({ lockedAt: new Date() })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, "running"), eq(jobs.lockedBy, workerId)))
    .returning({ id: jobs.id });
  return rows.length > 0;
}

/**
 * Startet den Heartbeat fuer einen laufenden Job. Die Rueckgabe beendet ihn und wartet eine laufende
 * Erneuerung ab, damit nach dem Abschluss keine Schreibzugriffe mehr nachlaufen. Der Timer haelt den
 * Prozess nicht am Leben (unref); Fehler werden protokolliert und beim naechsten Takt erneut versucht.
 */
function startHeartbeat(jobId: string, workerId: string): () => Promise<void> {
  let inFlight: Promise<void> | null = null;
  let stopped = false;
  const tick = (): void => {
    if (stopped || inFlight) return;
    inFlight = heartbeat(jobId, workerId)
      .then((owned) => {
        if (!owned && !stopped) log("error", "job_lock_lost", { jobId, workerId });
      })
      .catch((err: unknown) => log("error", "job_heartbeat_failed", { jobId, error: formatJobError(err) }))
      .finally(() => {
        inFlight = null;
      });
  };
  const timer = setInterval(tick, heartbeatIntervalMs);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (inFlight) await inFlight;
  };
}

/** Benachrichtigt die Verwaltung ueber einen endgueltig gescheiterten Job (hoechstens einmal je Job und Tag). */
async function alertDeadJob(job: JobRow, errorText: string, now: Date): Promise<void> {
  // Keine Alarmschleife, wenn der Alarm selbst nicht zustellbar ist.
  const payload = job.payload as { template?: unknown } | null;
  if (job.type === "email.send" && payload?.template === "admin_alert") return;
  try {
    const settings = await getSettings();
    await enqueueJob(
      "email.send",
      {
        to: settings.shop.supportEmail || settings.company.email,
        template: "admin_alert",
        locale: settings.shop.defaultLocale,
        data: {
          subject: `Job endgueltig fehlgeschlagen: ${job.type}`,
          message: [
            `Job-ID: ${job.id}`,
            `Typ: ${job.type}`,
            `Versuche: ${job.attempts}/${job.maxAttempts}`,
            `Nutzdaten: ${JSON.stringify(job.type === "email.send" ? { template: payload?.template } : job.payload)}`,
            "",
            "Letzter Fehler:",
            errorText,
          ].join("\n"),
        },
        entity: "job",
        entityId: job.id,
      },
      { dedupeKey: `job-dead:${job.id}:${now.toISOString().slice(0, 10)}` },
    );
  } catch (err) {
    log("error", "job_alert_failed", { jobId: job.id, error: formatJobError(err) });
  }
}

/**
 * Endgueltig gescheiterte Jobs zusaetzlich ins Fehlerprotokoll (Modul ops, Quelle "job:<typ>"). Dynamischer
 * Import, damit kein Modulzyklus entsteht (ops registriert selbst einen Job-Handler). Wirft nie.
 */
async function captureDeadJob(job: Pick<JobRow, "id" | "type" | "attempts">, err: unknown): Promise<void> {
  try {
    const { captureException } = await import("@/server/ops/errors");
    await captureException(`job:${job.type}`, err, { jobId: job.id, attempt: job.attempts });
  } catch (captureError) {
    log("error", "job_capture_failed", { jobId: job.id, error: formatJobError(captureError) });
  }
}

/**
 * Gibt haengende Jobs wieder frei: solche, deren Sperre seit STALE_LOCK_MS nicht per Heartbeat erneuert wurde
 * (Worker abgestuerzt). Der abgebrochene Lauf zaehlt als Fehlversuch, damit ein Job, der den Prozess jedes
 * Mal zum Absturz bringt, nicht endlos wiederholt wird.
 */
async function releaseStaleJobs(now: Date): Promise<void> {
  const db = await getDb();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
  const errorText = `Zeitueberschreitung: Sperre des laufenden Jobs wurde seit ${Math.round(STALE_LOCK_MS / 60_000)} Minuten nicht erneuert (Worker abgebrochen?).`;
  const stale = and(eq(jobs.status, "running"), lt(jobs.lockedAt, staleBefore));

  const dead = await db
    .update(jobs)
    .set({ status: "dead", attempts: sql`${jobs.attempts} + 1`, lastError: errorText, lockedAt: null, lockedBy: null, finishedAt: now })
    .where(and(stale, gte(sql`${jobs.attempts} + 1`, jobs.maxAttempts)))
    .returning();
  for (const job of dead) {
    log("error", "job_dead", { jobId: job.id, type: job.type, error: errorText });
    await alertDeadJob(job, errorText, now);
    await captureDeadJob(job, new Error(errorText));
  }

  await db
    .update(jobs)
    .set({ status: "pending", attempts: sql`${jobs.attempts} + 1`, lastError: errorText, lockedAt: null, lockedBy: null, runAt: now })
    .where(stale);
}

/**
 * Markiert einen erfolgreich beendeten Lauf als erledigt. Ein Erfolg geht nie verloren: Wurde die Sperre
 * zwischenzeitlich freigegeben (z. B. als haengend eingestuft) oder von einem anderen Worker uebernommen,
 * wird der Job trotzdem abgeschlossen - der Lauf ist erfolgt, eine Wiederholung waere ein Duplikat.
 */
async function completeJob(job: JobRow, workerId: string): Promise<void> {
  const db = await getDb();
  // Zugangslinks (Passwort-Reset, E-Mail-Bestaetigung) nach dem Versand nicht in der Jobtabelle liegen lassen.
  const redacted = redactedPayload(job);
  const done = { status: "done" as const, finishedAt: new Date(), lastError: null, lockedAt: null, lockedBy: null, ...(redacted ? { payload: redacted } : {}) };
  const mine = await db
    .update(jobs)
    .set(done)
    .where(and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.lockedBy, workerId)))
    .returning({ id: jobs.id });
  if (mine.length > 0) return;

  const recovered = await db
    .update(jobs)
    .set(done)
    .where(and(eq(jobs.id, job.id), ne(jobs.status, "done")))
    .returning({ status: jobs.status });
  if (recovered.length > 0) log("error", "job_completed_after_lock_lost", { jobId: job.id, type: job.type, workerId });
}

async function failJob(job: JobRow, workerId: string, err: unknown): Promise<void> {
  const db = await getDb();
  const now = new Date();
  const errorText = jobFailureText(err);
  const attempts = job.attempts + 1;
  const isDead = isPermanentJobFailure(err) || attempts >= job.maxAttempts;
  const mine = and(eq(jobs.id, job.id), eq(jobs.status, "running"), eq(jobs.lockedBy, workerId));

  if (isDead) {
    // Ein endgueltig gescheiterter Job wird nicht automatisch wiederholt; der Zugangslink darf nicht liegen bleiben.
    const redacted = redactedPayload(job);
    const rows = await db
      .update(jobs)
      .set({ status: "dead", attempts, lastError: errorText, lockedAt: null, lockedBy: null, finishedAt: now, ...(redacted ? { payload: redacted } : {}) })
      .where(mine)
      .returning();
    log("error", "job_dead", { jobId: job.id, type: job.type, attempts, error: errorText });
    const deadJob = rows[0];
    if (deadJob) {
      await alertDeadJob(deadJob, errorText, now);
      await captureDeadJob(deadJob, err);
    }
    return;
  }

  const runAt = new Date(now.getTime() + computeBackoffMs(job.attempts));
  await db.update(jobs).set({ status: "pending", attempts, lastError: errorText, lockedAt: null, lockedBy: null, runAt }).where(mine);
  log("error", "job_failed", { jobId: job.id, type: job.type, attempts, retryAt: runAt.toISOString(), error: errorText });
}

const runOptionsSchema = z
  .object({
    limit: z.number().int().min(1).max(MAX_LIMIT).optional(),
    workerId: z.string().min(1).max(200).optional(),
  })
  .optional();

export const runDueJobs: JobsModule["runDueJobs"] = async (opts) => {
  const parsed = runOptionsSchema.safeParse(opts);
  if (!parsed.success) throw new DomainError("job_options_invalid", parsed.error.message);
  const limit = parsed.data?.limit ?? DEFAULT_LIMIT;
  const workerId = parsed.data?.workerId ?? `worker-${process.pid}-${randomUUID().slice(0, 8)}`;

  await releaseStaleJobs(new Date());

  let processed = 0;
  while (processed < limit) {
    const job = await claimNextJob(workerId, new Date());
    if (!job) break;
    processed += 1;
    try {
      if (!isJobType(job.type)) throw new PermanentJobError(`Unbekannter Jobtyp: ${job.type}`);
      // Waehrend der Verarbeitung die Sperre periodisch erneuern, damit lang laufende Jobs nicht als haengend gelten.
      const stopHeartbeat = startHeartbeat(job.id, workerId);
      try {
        await dispatch(job.type, job.payload, { jobId: job.id, attempt: job.attempts + 1 });
      } finally {
        await stopHeartbeat();
      }
      await completeJob(job, workerId);
    } catch (err) {
      await failJob(job, workerId, err);
    }
  }
  return processed;
};

/* ------------------------------------------------------------------ */
/* Wiederkehrende Aufgaben                                             */
/* ------------------------------------------------------------------ */

/** Sicherheitsnetz: unbezahlte Bestellungen nach Ablauf der Zahlungsfrist zur Stornierung einreihen. */
async function enqueueUnpaidOrderCancellations(now: Date): Promise<void> {
  const db = await getDb();
  const settings = await getSettings();
  const cutoff = new Date(now.getTime() - settings.shop.unpaidOrderTimeoutMinutes * 60_000);
  const overdue = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.status, "pending_payment"), lt(orders.createdAt, cutoff)))
    .limit(200);
  for (const order of overdue) {
    await enqueueJob("orders.cancel_unpaid", { orderId: order.id }, { dedupeKey: `orders.cancel_unpaid:${order.id}` });
  }
}

export const scheduleRecurring: JobsModule["scheduleRecurring"] = async () => {
  const now = new Date();
  const steps: [string, () => Promise<unknown>][] = [
    [
      "feed_sync",
      async () => {
        const suppliers: { enqueueDueFeedSyncs(): Promise<number> } = await import("@/server/suppliers");
        await suppliers.enqueueDueFeedSyncs();
      },
    ],
    [
      "poll_tracking",
      async () => {
        // Per API uebermittelte Lieferantenbestellungen ohne Sendung: Tracking-Abruf einreihen.
        const suppliers: { enqueueDueTrackingPolls(): Promise<number> } = await import("@/server/suppliers");
        await suppliers.enqueueDueTrackingPolls();
      },
    ],
    ["cancel_unpaid", () => enqueueUnpaidOrderCancellations(now)],
    // Einmal taeglich aufraeumen: das Datum im dedupeKey verhindert Mehrfacheinreihung.
    ["cleanup", () => enqueueJob("maintenance.cleanup", {}, { dedupeKey: `maintenance.cleanup:${now.toISOString().slice(0, 10)}` })],
  ];

  // Wiederkehrende Aufgaben der Fachmodule (registerRecurringTask); jede einzeln abgesichert.
  try {
    const { loadJobExtensions } = await import("./extensions");
    const { listRecurringTasks } = await import("./registry");
    const loadResult = await loadJobExtensions();
    for (const failed of loadResult.failed) {
      steps.push([`extension_load:${failed.module}`, () => Promise.reject(new Error(failed.error))]);
    }
    for (const { name, task } of listRecurringTasks()) steps.push([name, () => task(now)]);
  } catch (err) {
    steps.push(["extensions", () => Promise.reject(err)]);
  }

  // Ein fehlgeschlagener Schritt darf die uebrigen nicht blockieren.
  const failures: string[] = [];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      const text = formatJobError(err);
      failures.push(`${name}: ${text}`);
      log("error", "schedule_step_failed", { step: name, error: text });
    }
  }
  if (failures.length > 0) throw new DomainError("schedule_failed", failures.join(" | ").slice(0, MAX_ERROR_LENGTH));
};

/* ------------------------------------------------------------------ */
/* Verwaltung                                                          */
/* ------------------------------------------------------------------ */

const listFilterSchema = z
  .object({
    status: z.enum(JOB_STATUSES).optional(),
    type: z.enum(JOB_TYPES).optional(),
  })
  .optional();
const paginationSchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(200).optional(),
  })
  .optional();

export type JobListFilter = { status?: JobStatus; type?: JobType };
export type JobListResult = { items: JobRow[]; total: number; page: number; pageSize: number };

export async function listJobs(filter?: JobListFilter, pagination?: { page?: number; pageSize?: number }): Promise<JobListResult> {
  const f = listFilterSchema.safeParse(filter);
  const p = paginationSchema.safeParse(pagination);
  if (!f.success || !p.success) throw new DomainError("job_filter_invalid", (f.error ?? p.error)?.message);
  const page = p.data?.page ?? 1;
  const pageSize = p.data?.pageSize ?? 50;

  const conditions: SQL[] = [];
  if (f.data?.status) conditions.push(eq(jobs.status, f.data.status));
  if (f.data?.type) conditions.push(eq(jobs.type, f.data.type));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(jobs).where(where);
  const items = await db
    .select()
    .from(jobs)
    .where(where)
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, total: totalRow?.n ?? 0, page, pageSize };
}

/** Setzt einen gescheiterten (oder wartenden) Job auf sofortige Ausfuehrung mit frischem Versuchszaehler. */
export async function retryJob(id: string): Promise<void> {
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) throw new DomainError("job_not_found", `Job ${String(id)} nicht gefunden.`);
  const db = await getDb();
  const [existing] = await db.select({ status: jobs.status, payload: jobs.payload }).from(jobs).where(eq(jobs.id, parsedId.data));
  if (!existing) throw new DomainError("job_not_found", `Job ${parsedId.data} nicht gefunden.`);
  // Mails mit Zugangslink werden nach Abschluss geleert und koennen nicht erneut versendet werden (neuen Link anfordern).
  if ((existing.payload as { redacted?: unknown } | null)?.redacted === true) {
    throw new DomainError("job_not_retryable", "Die Nutzdaten dieses Jobs wurden aus Sicherheitsgruenden entfernt; bitte den Vorgang neu ausloesen.", {
      status: existing.status,
      reason: "payload_redacted",
    });
  }
  const updated = await db
    .update(jobs)
    .set({ status: "pending", attempts: 0, runAt: new Date(), lockedAt: null, lockedBy: null, finishedAt: null })
    .where(and(eq(jobs.id, parsedId.data), sql`${jobs.status} in ('dead', 'failed', 'pending')`))
    .returning({ id: jobs.id });
  if (updated.length > 0) return;

  throw new DomainError("job_not_retryable", `Job im Status ${existing.status} kann nicht wiederholt werden.`, { status: existing.status });
}

export type JobStats = {
  byStatus: Record<JobStatus, number>;
  total: number;
  /** Wartende Jobs, deren Ausfuehrungszeit erreicht ist. */
  due: number;
  /** Aeltester faelliger Zeitpunkt - zeigt, ob die Verarbeitung haengt. */
  oldestDueAt: Date | null;
};

export async function getJobStats(): Promise<JobStats> {
  const db = await getDb();
  const now = new Date();
  const grouped = await db.select({ status: jobs.status, n: count() }).from(jobs).groupBy(jobs.status);
  const byStatus: Record<JobStatus, number> = { pending: 0, running: 0, done: 0, failed: 0, dead: 0 };
  let total = 0;
  for (const row of grouped) {
    byStatus[row.status] = row.n;
    total += row.n;
  }
  const [dueRow] = await db
    .select({ n: count(), oldest: min(jobs.runAt) })
    .from(jobs)
    .where(and(eq(jobs.status, "pending"), lte(jobs.runAt, now)));
  return { byStatus, total, due: dueRow?.n ?? 0, oldestDueAt: dueRow?.oldest ?? null };
}

const _contract: JobsModule = { enqueueJob, runDueJobs, scheduleRecurring };
void _contract;

// Typhilfe fuer Aufrufer, die Nutzdaten vorab bauen.
export type { JobPayloads, JobType };
