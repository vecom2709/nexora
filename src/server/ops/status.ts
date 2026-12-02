import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import path from "node:path";
import { count, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { jobs } from "@/db/schema";
import { env } from "@/lib/env";
import type { ConnectionState, DiskUsage, SystemStatus } from "@/server/contracts";
import { getJobStats, listMissingJobHandlers, loadJobExtensions, type ExtensionLoadResult } from "@/server/jobs";
import { getSettings } from "@/server/settings";
import { backupDirectory, backupDirectoryWarning, databaseDriver, latestBackupRun } from "./backup";
import { countUnresolvedErrors } from "./errors";
import { latestHeartbeat, readHeartbeats, type Heartbeats } from "./heartbeat";

/** Stripe-Modus nach derselben Regel wie payments.stripeMode() (ohne das Zahlungsmodul zu laden). */
export function stripeModeFromEnv(): SystemStatus["integrations"]["stripe"] {
  const e = env();
  const key = e.STRIPE_SECRET_KEY.trim();
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) return "test";
  if ((key.startsWith("sk_live_") || key.startsWith("rk_live_")) && e.STRIPE_LIVE_MODE_CONFIRMED === "true") return "live";
  return "not_connected";
}

/** SMTP gilt als verbunden, sobald Server und Absender gesetzt sind (ein echter Versuch: Einrichtung -> E-Mail-Test). */
export function smtpState(smtpHost: string, sender: string): ConnectionState {
  return smtpHost.trim() !== "" && sender.trim() !== "" ? "connected" : "not_connected";
}

/**
 * Telegram-Zustand laut Modul notify (getNotifyStatus().telegram.state: Token und Chat-ID vorhanden). Dynamischer
 * Import (notify laedt E-Mail und Jobs); scheitert er, gilt die eigene Regel telegramState().
 */
async function telegramFromNotify(fallback: () => ConnectionState): Promise<ConnectionState> {
  try {
    const { getNotifyStatus } = await import("@/server/notify");
    return (await getNotifyStatus()).telegram.state;
  } catch {
    return fallback();
  }
}

/** Telegram braucht Token (Umgebung), eingeschalteten Kanal und Chat-ID. */
export function telegramState(token: string, enabled: boolean, chatId: string): ConnectionState {
  return token.trim() !== "" && enabled && chatId.trim() !== "" ? "connected" : "not_connected";
}

let lastExtensionLoad: ExtensionLoadResult | null = null;

async function loadExtensionsSafely(): Promise<void> {
  try {
    lastExtensionLoad = await loadJobExtensions();
  } catch {
    // loadJobExtensions faengt Fehler je Modul selbst ab; hier nur zur Sicherheit.
  }
}

async function pingDatabase(): Promise<{ ok: boolean; latencyMs: number | null }> {
  const started = performance.now();
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    return { ok: true, latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { ok: false, latencyMs: null };
  }
}

/** Speicherplatz am Datenbank-/Projektordner und am Sicherungsordner. */
async function diskUsage(): Promise<SystemStatus["disk"]> {
  const dataDir = databaseDriver() === "pglite" ? path.join(process.cwd(), ".data") : process.cwd();
  const [data, backups] = await Promise.all([diskInfo(dataDir), diskInfo(backupDirectory())]);
  return { data, backups };
}

/** Herzschlag von Worker/Cron (nur mit erreichbarer Datenbank). */
async function heartbeatStatus(databaseOk: boolean, now: Date): Promise<{ beats: Heartbeats; heartbeat: SystemStatus["heartbeat"] }> {
  let beats: Heartbeats = { worker: null, scheduler: null };
  if (databaseOk) {
    try {
      beats = await readHeartbeats();
    } catch {
      // Herzschlag nicht lesbar: gilt als unbekannt.
    }
  }
  const latest = latestHeartbeat(beats, now);
  return { beats, heartbeat: { lastBeatAt: latest.at, source: latest.source, fresh: latest.fresh } };
}

/** Systemstatus laut Vertrag (OpsModule.systemStatus). Prueft keine Berechtigung (Aufrufer: system.read). */
export async function systemStatus(): Promise<SystemStatus> {
  return (await collectStatus(new Date())).status;
}

async function collectStatus(now: Date): Promise<{ status: SystemStatus; beats: Heartbeats }> {
  const checkedAt = now;
  // Im Webprozess sind die Erweiterungsmodule sonst nicht geladen; ohne diesen Schritt fehlten scheinbar alle Handler.
  await loadExtensionsSafely();
  const database = await pingDatabase();
  const driver = databaseDriver();
  const [disk, { beats, heartbeat }] = await Promise.all([diskUsage(), heartbeatStatus(database.ok, now)]);
  const build = buildInfo();
  if (!database.ok) {
    return {
      beats,
      status: {
        checkedAt,
        database: { ok: false, driver, latencyMs: null },
        jobs: { pending: 0, dead: 0, oldestDueAt: null, missingHandlers: listMissingJobHandlers() },
        integrations: { stripe: stripeModeFromEnv(), smtp: "not_connected", telegram: "not_connected" },
        lastBackup: null,
        unresolvedErrors: 0,
        disk,
        build,
        heartbeat,
      },
    };
  }
  const [stats, settings, backup, unresolvedErrors] = await Promise.all([getJobStats(), getSettings(), latestBackupRun(), countUnresolvedErrors()]);
  const e = env();
  const telegram = await telegramFromNotify(() =>
    telegramState(e.TELEGRAM_BOT_TOKEN, settings.notifications.telegramEnabled, settings.notifications.telegramChatId),
  );
  const status: SystemStatus = {
    checkedAt,
    database: { ok: true, driver, latencyMs: database.latencyMs },
    jobs: {
      pending: stats.byStatus.pending,
      dead: stats.byStatus.dead,
      oldestDueAt: stats.oldestDueAt,
      missingHandlers: listMissingJobHandlers(),
    },
    integrations: {
      stripe: stripeModeFromEnv(),
      smtp: smtpState(e.SMTP_HOST, e.SMTP_FROM || settings.company.email),
      telegram,
    },
    lastBackup: backup ? { status: backup.status, finishedAt: backup.finishedAt, sizeBytes: backup.sizeBytes } : null,
    unresolvedErrors,
    disk,
    build,
    heartbeat,
  };
  return { status, beats };
}

export type DiskInfo = DiskUsage;

/** Freier Speicher am Ort des Pfads (bzw. des naechsten vorhandenen Elternordners); null = nicht ermittelbar. */
export async function diskInfo(target: string): Promise<DiskInfo> {
  let current = path.resolve(target);
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  try {
    const info = await statfs(current);
    return { path: current, freeBytes: Number(info.bavail) * Number(info.bsize), totalBytes: Number(info.blocks) * Number(info.bsize) };
  } catch {
    return null;
  }
}

/** Version aus package.json (im Arbeitsverzeichnis) und Commit aus der Umgebung (Build-Argument); sonst null = unbekannt. */
export function buildInfo(): { version: string | null; commit: string | null; nodeVersion: string } {
  let version: string | null = process.env.npm_package_version?.trim() || null;
  if (!version) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as { version?: unknown };
      version = typeof pkg.version === "string" && pkg.version.trim() !== "" ? pkg.version.trim() : null;
    } catch {
      version = null;
    }
  }
  const rawCommit = (env().NEXORA_COMMIT || process.env.GIT_COMMIT || process.env.SOURCE_COMMIT || "").trim();
  const commit = /^[0-9a-f]{7,40}$/i.test(rawCommit) ? rawCommit.slice(0, 12) : null;
  return { version, commit, nodeVersion: process.version };
}

export type OperationsOverview = SystemStatus & {
  heartbeats: Heartbeats;
  /** Gleich SystemStatus.heartbeat (bestehender Name fuer die Verwaltungsseiten). */
  processing: SystemStatus["heartbeat"];
  jobsDue: number;
  jobsFailed: number;
  lastSuccessfulBackupAt: Date | null;
  backupDir: string;
  /** Betriebshinweise, z. B. "backup_dir_not_configured" (Produktion ohne BACKUP_DIR: Sicherungen im Projektordner). */
  warnings: { code: string; message: string }[];
  /** Erweiterungsmodule, die beim Laden scheiterten (ihre Jobs enden sonst mit job_handler_missing). */
  extensionFailures: { module: string; error: string }[];
  environment: "development" | "test" | "production";
  appUrl: string;
};

/** Systemstatus fuer die Verwaltung: Vertrag plus Herzschlag, Speicherplatz, Version. Prueft keine Berechtigung. */
export async function getOperationsOverview(now: Date = new Date()): Promise<OperationsOverview> {
  const { status, beats: heartbeats } = await collectStatus(now);
  const backupDir = backupDirectory();
  let jobsDue = 0;
  let jobsFailed = 0;
  let lastSuccessfulBackupAt: Date | null = null;
  if (status.database.ok) {
    const db = await getDb();
    const [stats, ok, failed] = await Promise.all([
      getJobStats(),
      latestBackupRun(true),
      db.select({ n: count() }).from(jobs).where(eq(jobs.status, "failed")),
    ]);
    jobsDue = stats.due;
    lastSuccessfulBackupAt = ok?.finishedAt ?? null;
    jobsFailed = failed[0]?.n ?? 0;
  }
  const e = env();
  const warnings: OperationsOverview["warnings"] = [];
  const backupWarning = backupDirectoryWarning({ NODE_ENV: e.NODE_ENV, BACKUP_DIR: process.env.BACKUP_DIR });
  if (backupWarning) {
    warnings.push({
      code: backupWarning,
      message: `BACKUP_DIR ist nicht gesetzt: Sicherungen landen in ${backupDir} (Projektordner) und gehen bei einer Neuinstallation bzw. einem neuen Container verloren. BACKUP_DIR auf ein dauerhaftes Laufwerk setzen.`,
    });
  }
  return {
    ...status,
    heartbeats,
    processing: status.heartbeat,
    jobsDue,
    jobsFailed,
    lastSuccessfulBackupAt,
    backupDir,
    warnings,
    extensionFailures: lastExtensionLoad?.failed ?? [],
    environment: e.NODE_ENV,
    appUrl: e.APP_URL,
  };
}
