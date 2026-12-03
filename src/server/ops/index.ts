import "server-only";
import { DomainError, type OpsModule } from "@/server/contracts";
import { enqueueJob, registerJobHandler, registerRecurringTask } from "@/server/jobs";
import { backupStamp, runBackup } from "./backup";
import { captureError, captureException, listErrors } from "./errors";
import { recordHeartbeat } from "./heartbeat";
import { systemStatus } from "./status";

/**
 * Modul ops: Fehlerprotokoll, Datensicherung, Systemstatus, Sicherheitsuebersicht, Installation Center.
 * Vertrag: OpsModule (src/server/contracts.ts). Modulfunktionen pruefen keine Berechtigung.
 */

export {
  captureError,
  captureException,
  listErrors,
  getErrorEvent,
  listErrorSources,
  countUnresolvedErrors,
  setErrorResolved,
  resolveAllErrors,
  ERROR_LEVELS,
  type ErrorLevel,
} from "./errors";
export {
  runBackup,
  runBackupWith,
  listBackupRuns,
  latestBackupRun,
  isBackupRunning,
  rotateBackups,
  failStaleBackups,
  backupDirectory,
  filesDirectory,
  databaseDriver,
  backupStamp,
  BACKUP_KINDS,
  BACKUP_STALE_MS,
  type BackupKind,
  type BackupOptions,
  type BackupResult,
  type BackupRunView,
} from "./backup";
export {
  systemStatus,
  getOperationsOverview,
  buildInfo,
  diskInfo,
  stripeModeFromEnv,
  smtpState,
  telegramState,
  type OperationsOverview,
  type DiskInfo,
} from "./status";
export { recordHeartbeat, readHeartbeats, latestHeartbeat, HEARTBEAT_KEY, HEARTBEAT_STALE_MS, type Heartbeats, type HeartbeatSource } from "./heartbeat";
export {
  listBackofficeAccountSecurity,
  listBackofficeSessions,
  listFailedLogins,
  findSessionOwner,
  findUserRole,
  FAILED_LOGIN_ACTIONS,
  type BackofficeAccountSecurity,
  type ActiveSessionView,
  type FailedLoginView,
} from "./security";
export { collectSetupFacts, getSetupOverview } from "./setup";
export {
  evaluateSetup,
  checkAppUrl,
  isValidIban,
  missingCompanyFieldKeys,
  SETUP_STEP_KEYS,
  SETUP_GROUPS,
  COMPANY_FIELD_KEYS,
  type SetupEvaluation,
  type SetupFacts,
  type SetupStepKey,
  type SetupStepResult,
  type SetupGroup,
  type CompanyFieldKey,
} from "./setup-evaluate";

/** Stunde (Ortszeit Rom), ab der die taegliche Datenbanksicherung eingereiht wird. */
export const DAILY_BACKUP_HOUR = 3;

/** Datum und Stunde in Europe/Rome (fuer die taegliche Sicherung). */
function romeDateAndHour(now: Date): { date: string; hour: number } {
  const stamp = backupStamp(now);
  return { date: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`, hour: Number(stamp.slice(9, 11)) };
}

/* ------------------------------------------------------------------ */
/* Jobs                                                                */
/* ------------------------------------------------------------------ */

registerJobHandler("backup.run", async (payload, ctx) => {
  try {
    const triggeredBy = payload.triggeredBy && /^[0-9a-f-]{36}$/i.test(payload.triggeredBy) ? payload.triggeredBy : null;
    const result = await runBackup(payload.kind, triggeredBy);
    // Fehlschlag ist in backup_runs und im Fehlerprotokoll vermerkt; ein Wiederholungsversuch wuerde dasselbe Ergebnis liefern.
    if (result.status === "failed") {
      console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "backup_failed", jobId: ctx.jobId, backupRunId: result.backupRunId }));
    }
  } catch (error) {
    if (error instanceof DomainError && error.code === "backup_running") return;
    await captureException("job:backup.run", error, { jobId: ctx.jobId, attempt: ctx.attempt });
    throw error;
  }
});

/** Herzschlag fuer den Systemstatus, auch wenn nur /api/cron (ohne Worker) die Jobs verarbeitet. */
registerRecurringTask("ops.heartbeat", async () => {
  await recordHeartbeat("scheduler");
});

/**
 * Taegliche Vollsicherung ab 03:00 Uhr (Rom), einmal je Kalendertag dank dedupeKey: Datenbank plus
 * Medienbibliothek (eigene Bilder) bzw. Dateiablage, soweit vorhanden - ohne Bilder entspricht sie der Datenbanksicherung.
 */
registerRecurringTask("ops.daily_backup", async (now) => {
  const { date, hour } = romeDateAndHour(now);
  if (hour < DAILY_BACKUP_HOUR) return;
  await enqueueJob("backup.run", { kind: "full", triggeredBy: null }, { dedupeKey: `backup.run:daily:${date}`, maxAttempts: 1 });
});

const _contract: OpsModule = { captureError, listErrors, runBackup, systemStatus };
void _contract;
