import "server-only";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, count, desc, eq, lt, sql } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import { backupRuns } from "@/db/schema";
import { DomainError, type OpsModule, type Paginated } from "@/server/contracts";
import { mediaDir } from "@/server/media";
import { describeErrorSafely, maskSecrets } from "@/server/shared/sanitize";
import { captureException } from "./errors";

/**
 * Datensicherung aus der Anwendung heraus (Job backup.run, Schaltflaeche "Jetzt sichern").
 * Keine Fremddienste: Die Sicherung landet im Ordner BACKUP_DIR (Standard: <Projekt>/backups).
 *
 * - PGlite (eingebettete Datenbank): konsistenter Abzug des laufenden Datenverzeichnisses ueber
 *   PGlite.dumpDataDir() - anders als scripts/backup.sh muss der Shop dafuer NICHT gestoppt werden.
 *   Wiederherstellung: scripts/restore.sh pglite-dump <Datei>.
 * - PostgreSQL: pg_dump im Custom-Format (Passwort nur ueber die Umgebung, nie in der Prozessliste).
 *   Wiederherstellung: scripts/restore.sh postgres|docker <Datei>.
 * - Dateien: Ordner NEXORA_FILES_DIR (Standard: <Projekt>/storage) als tar.gz, falls vorhanden.
 *
 * Jeder Lauf steht in backup_runs. Alte Sicherungen werden wie bei scripts/backup.sh rotiert
 * (aelter als BACKUP_KEEP_DAYS Tage, die neuesten BACKUP_KEEP_MIN bleiben immer).
 * Die Sicherung enthaelt personenbezogene Daten; die Datei .env (APP_SECRET) ist NICHT enthalten.
 */

export type BackupKind = "database" | "files" | "full";
export const BACKUP_KINDS = ["database", "files", "full"] as const satisfies readonly BackupKind[];

/** Laeuft eine Sicherung laenger, gilt sie als abgebrochen (Prozess beendet, Server neu gestartet). */
export const BACKUP_STALE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_KEEP_DAYS = 14;
const DEFAULT_KEEP_MIN = 7;
const PG_DUMP_TIMEOUT_MS = 60 * 60 * 1000;
const MAX_STDERR = 4000;

/** Namen der von der Anwendung geschriebenen Sicherungen (nur diese werden rotiert). */
const OWN_BACKUP_RE = /^nexora-(?:db|pglite|files|full)-\d{8}-\d{6}(?:\.dump|\.tar\.gz)?$/;

export type BackupOptions = {
  /** Zielordner; Standard BACKUP_DIR bzw. <Projekt>/backups. */
  dir?: string;
  /** Dateiablage fuer kind files/full; Standard NEXORA_FILES_DIR bzw. <Projekt>/storage. */
  filesDir?: string;
  /** Medienbibliothek (eigene Bilder) fuer kind files/full; Standard MEDIA_DIR bzw. <Projekt>/media. */
  mediaDir?: string;
  now?: Date;
  keepDays?: number;
  keepMin?: number;
};

export type BackupResult = Awaited<ReturnType<OpsModule["runBackup"]>>;

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || !/^\d{1,6}$/.test(raw.trim())) return fallback;
  return Number.parseInt(raw.trim(), 10);
}

/** Zielordner der Sicherungen (Umgebungsvariable BACKUP_DIR wie bei scripts/backup.sh). */
export function backupDirectory(): string {
  const configured = process.env.BACKUP_DIR?.trim();
  if (configured && configured !== "") return path.resolve(configured);
  // In automatisierten Tests nie in den Projektordner schreiben (z. B. wenn ein Test zufaellig den Tagesjob ausfuehrt).
  if (process.env.NODE_ENV === "test") return path.join(tmpdir(), "nexora-test-backups");
  return path.resolve(path.join(process.cwd(), "backups"));
}

/**
 * Hinweis fuer den Systemstatus: In Produktion ohne BACKUP_DIR landen Sicherungen still im Projektordner
 * (<cwd>/backups) - der geht bei einem neuen Container bzw. einer Neuinstallation mit verloren. null = kein Hinweis.
 */
export function backupDirectoryWarning(env: { NODE_ENV?: string; BACKUP_DIR?: string } = process.env): string | null {
  if (env.NODE_ENV !== "production") return null;
  if ((env.BACKUP_DIR ?? "").trim() !== "") return null;
  return "backup_dir_not_configured";
}

/** Ordner der Dateiablage (Umgebungsvariable NEXORA_FILES_DIR); der Shop legt Produktbilder derzeit als Adressen ab. */
export function filesDirectory(): string {
  const configured = process.env.NEXORA_FILES_DIR?.trim();
  return path.resolve(configured && configured !== "" ? configured : path.join(process.cwd(), "storage"));
}

/** Datenbanktreiber nach derselben Regel wie src/db/index.ts. */
export function databaseDriver(url: string = process.env.DATABASE_URL ?? ""): "pglite" | "pg" {
  return url.startsWith("postgres://") || url.startsWith("postgresql://") ? "pg" : "pglite";
}

/** Zeitstempel fuer Dateinamen in Ortszeit des Firmensitzes: JJJJMMTT-HHMMSS. */
export function backupStamp(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}${get("second")}`;
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve())
      .on("error", reject);
  });
  return hash.digest("hex");
}

/** Pruefsumme im Format von sha256sum (scripts/restore.sh prueft sie). */
async function writeChecksum(file: string): Promise<void> {
  await writeFile(`${file}.sha256`, `${await sha256File(file)}  ${path.basename(file)}\n`, { mode: 0o600 });
}

async function pathSize(target: string): Promise<number> {
  const info = await stat(target);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of await readdir(target)) total += await pathSize(path.join(target, entry));
  return total;
}

/** Fuehrt ein Programm ohne Shell aus; Fehlerausgabe gekuerzt und entschaerft. */
function runProgram(command: string, args: string[], opts: { cwd?: string; env?: Record<string, string>; timeoutMs: number; missingHint: string }): Promise<void> {
  return new Promise((resolve, reject) => {
    let stderr = "";
    let settled = false;
    const child = spawn(command, args, { cwd: opts.cwd, env: opts.env as NodeJS.ProcessEnv | undefined, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(new Error(`${command}: Zeitlimit ueberschritten`));
    }, opts.timeoutMs);
    function finish(error: Error | null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    }
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < MAX_STDERR) stderr += chunk;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(new Error(error.code === "ENOENT" ? opts.missingHint : `${command}: ${error.message}`));
    });
    child.on("close", (code) => {
      if (code === 0) finish(null);
      else finish(new Error(`${command} endete mit Code ${code ?? "?"}: ${maskSecrets(stderr.trim()).slice(0, MAX_STDERR)}`));
    });
  });
}

/** Nur die fuer pg_dump noetigen Variablen; das Passwort steht in PGPASSWORD, nicht in der Befehlszeile. */
function pgEnvironment(url: string): Record<string, string> {
  const u = new URL(url);
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? process.env.Path ?? "",
    PGHOST: u.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")),
  };
  const sslmode = u.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  // Unter Windows braucht ein Kindprozess diese Variablen, um ueberhaupt zu starten.
  for (const key of ["SYSTEMROOT", "SystemRoot", "WINDIR", "HOME", "USERPROFILE", "TEMP", "TMP"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

type PgliteClient = { dumpDataDir?: (compression?: "none" | "gzip" | "auto") => Promise<Blob> };

async function dumpDatabase(db: Db, dir: string, stamp: string): Promise<string> {
  const driver = databaseDriver();
  if (driver === "pglite") {
    const client = (db as unknown as { $client?: PgliteClient }).$client;
    if (!client || typeof client.dumpDataDir !== "function") {
      throw new Error("Die eingebettete Datenbank unterstuetzt keinen Abzug im laufenden Betrieb (dumpDataDir fehlt).");
    }
    const target = path.join(dir, `nexora-pglite-${stamp}.tar.gz`);
    const blob = await client.dumpDataDir("gzip");
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (bytes.length === 0) throw new Error("Der Abzug der eingebetteten Datenbank ist leer.");
    await writeFile(`${target}.partial`, bytes, { mode: 0o600 });
    await rename(`${target}.partial`, target);
    return target;
  }
  const target = path.join(dir, `nexora-db-${stamp}.dump`);
  const partial = `${target}.partial`;
  try {
    await runProgram("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--file=${partial}`], {
      env: pgEnvironment(process.env.DATABASE_URL ?? ""),
      timeoutMs: PG_DUMP_TIMEOUT_MS,
      missingHint:
        "pg_dump wurde nicht gefunden. postgresql-client in der Hauptversion des Datenbankservers installieren oder auf dem Server scripts/backup.sh verwenden.",
    });
    const info = await stat(partial);
    if (info.size === 0) throw new Error("pg_dump hat eine leere Datei geschrieben.");
    await rename(partial, target);
    return target;
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

/** Vorhandene Quellordner der Dateisicherung: Dateiablage (NEXORA_FILES_DIR) und Medienbibliothek (MEDIA_DIR). */
async function existingDirectories(sources: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const source of new Set(sources.map((entry) => path.resolve(entry)))) {
    if (existsSync(source) && (await stat(source)).isDirectory()) found.push(source);
  }
  return found;
}

/**
 * Packt die vorhandenen Quellordner in ein Archiv; jeder Ordner erscheint darin unter seinem Namen
 * (z. B. "media/<bild>.webp", "storage/..."). Ohne vorhandenen Ordner: null.
 */
async function archiveFiles(sources: readonly string[], dir: string, stamp: string): Promise<string | null> {
  const folders = await existingDirectories(sources);
  if (folders.length === 0) return null;
  const name = `nexora-files-${stamp}.tar.gz`;
  const target = path.join(dir, name);
  // Relativer Archivname im Zielordner: GNU tar hielte "C:\..." sonst fuer einen entfernten Rechner.
  const args = ["-czf", `${name}.partial`, ...folders.flatMap((folder) => ["-C", path.dirname(folder), path.basename(folder)])];
  try {
    await runProgram("tar", args, {
      cwd: dir,
      timeoutMs: PG_DUMP_TIMEOUT_MS,
      missingHint: "Das Programm tar wurde nicht gefunden.",
    });
    await rename(`${target}.partial`, target);
    return target;
  } catch (error) {
    await rm(`${target}.partial`, { force: true });
    throw error;
  }
}

/** Markiert haengengebliebene Laeufe (Prozess beendet waehrend der Sicherung) als fehlgeschlagen. */
export async function failStaleBackups(now: Date = new Date()): Promise<number> {
  const db = await getDb();
  const rows = await db
    .update(backupRuns)
    .set({ status: "failed", finishedAt: now, error: "Abgebrochen: Die Sicherung wurde nicht abgeschlossen (Prozess beendet oder Zeitlimit)." })
    .where(and(eq(backupRuns.status, "running"), lt(backupRuns.startedAt, new Date(now.getTime() - BACKUP_STALE_MS))))
    .returning({ id: backupRuns.id });
  return rows.length;
}

/**
 * Loescht eigene Sicherungen, die aelter als keepDays sind; je Art (db, pglite, files, full) bleiben die
 * neuesten keepMin immer erhalten. Fremde Dateien im Ordner (z. B. von scripts/backup.sh) bleiben unberuehrt.
 */
export async function rotateBackups(dir: string, keepDays: number, keepMin: number, now: Date = new Date()): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = (await readdir(dir)).filter((name) => OWN_BACKUP_RE.test(name));
  const withTime = await Promise.all(
    entries.map(async (name) => ({
      name,
      kind: /^nexora-([a-z]+)-/.exec(name)?.[1] ?? "",
      stamp: /(\d{8}-\d{6})/.exec(name)?.[1] ?? "",
      mtime: (await stat(path.join(dir, name))).mtime,
    })),
  );
  withTime.sort((a, b) => b.stamp.localeCompare(a.stamp));
  const cutoff = now.getTime() - keepDays * 24 * 60 * 60 * 1000;
  const seen = new Map<string, number>();
  const removed: string[] = [];
  for (const entry of withTime) {
    const position = (seen.get(entry.kind) ?? 0) + 1;
    seen.set(entry.kind, position);
    if (position <= keepMin || entry.mtime.getTime() >= cutoff) continue;
    await rm(path.join(dir, entry.name), { recursive: true, force: true });
    await rm(path.join(dir, `${entry.name}.sha256`), { force: true });
    removed.push(entry.name);
  }
  return removed;
}

async function performBackup(db: Db, kind: BackupKind, dir: string, fileSources: readonly string[], stamp: string): Promise<string> {
  if (kind === "database") {
    const file = await dumpDatabase(db, dir, stamp);
    await writeChecksum(file);
    return file;
  }
  if (kind === "files") {
    const file = await archiveFiles(fileSources, dir, stamp);
    if (!file) throw new Error(`Weder Dateiablage noch Medienbibliothek vorhanden (${fileSources.join(", ")}). Gesichert wird dann mit "Datenbank".`);
    await writeChecksum(file);
    return file;
  }
  const folder = path.join(dir, `nexora-full-${stamp}`);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    await writeChecksum(await dumpDatabase(db, folder, stamp));
    const files = await archiveFiles(fileSources, folder, stamp);
    if (files) await writeChecksum(files);
    return folder;
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Fuehrt eine Sicherung aus und protokolliert sie in backup_runs. Liefert bei technischem Fehlschlag
 * status "failed" (mit Fehlertext), statt zu werfen; parallel laufende Sicherung: DomainError("backup_running").
 */
export async function runBackupWith(kind: BackupKind, actorId: string | null = null, opts: BackupOptions = {}): Promise<BackupResult> {
  if (!(BACKUP_KINDS as readonly string[]).includes(kind)) throw new DomainError("invalid_input", "Unbekannte Sicherungsart.");
  const now = opts.now ?? new Date();
  // Pfade sind Laufzeitkonfiguration (BACKUP_DIR/NEXORA_FILES_DIR), nicht Teil des Builds.
  const dir = path.resolve(/*turbopackIgnore: true*/ opts.dir ?? backupDirectory());
  const filesDir = path.resolve(/*turbopackIgnore: true*/ opts.filesDir ?? filesDirectory());
  await failStaleBackups(now);
  const db = await getDb();

  // Sperre gegen parallele Laeufe: Pruefen und Anlegen in einer Transaktion unter einer Advisory-Sperre.
  const runId = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('nexora.ops.backup'))`);
    const [running] = await tx.select({ n: count() }).from(backupRuns).where(eq(backupRuns.status, "running"));
    if ((running?.n ?? 0) > 0) throw new DomainError("backup_running", "Es laeuft bereits eine Datensicherung.");
    const inserted = await tx
      .insert(backupRuns)
      .values({ kind, status: "running", triggeredBy: actorId, startedAt: now })
      .returning({ id: backupRuns.id });
    const id = inserted[0]?.id;
    if (!id) throw new DomainError("backup_failed", "Der Sicherungslauf konnte nicht angelegt werden.");
    return id;
  });

  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = await performBackup(db, kind, dir, [filesDir, opts.mediaDir ?? mediaDir()], backupStamp(now));
    const sizeBytes = await pathSize(target);
    await db.update(backupRuns).set({ status: "succeeded", path: target, sizeBytes, finishedAt: new Date(), error: null }).where(eq(backupRuns.id, runId));
    try {
      await rotateBackups(dir, opts.keepDays ?? intFromEnv("BACKUP_KEEP_DAYS", DEFAULT_KEEP_DAYS), opts.keepMin ?? intFromEnv("BACKUP_KEEP_MIN", DEFAULT_KEEP_MIN), now);
    } catch (error) {
      // Eine gescheiterte Rotation macht die Sicherung nicht ungueltig.
      await captureException("backup", error, { step: "rotate", backupRunId: runId }, "warning");
    }
    return { backupRunId: runId, status: "succeeded", path: target, error: null };
  } catch (error) {
    const message = describeErrorSafely(error).slice(0, 1000);
    await db.update(backupRuns).set({ status: "failed", finishedAt: new Date(), error: message }).where(eq(backupRuns.id, runId));
    await captureException("backup", error, { kind, backupRunId: runId });
    return { backupRunId: runId, status: "failed", path: null, error: message };
  }
}

/** Vertragsfunktion (OpsModule.runBackup). */
export async function runBackup(kind: BackupKind, actorId?: string | null): Promise<BackupResult> {
  return runBackupWith(kind, actorId ?? null);
}

export type BackupRunView = typeof backupRuns.$inferSelect & { fileName: string | null };

function toRunView(row: typeof backupRuns.$inferSelect): BackupRunView {
  return { ...row, fileName: row.path ? path.basename(row.path) : null };
}

/** Sicherungslaeufe, neueste zuerst. Prueft keine Berechtigung (Aufrufer: backups.manage). */
export async function listBackupRuns(query: { page?: number; pageSize?: number } = {}): Promise<Paginated<BackupRunView>> {
  const page = Number.isInteger(query.page) && (query.page ?? 0) >= 1 ? (query.page as number) : 1;
  const pageSize = Number.isInteger(query.pageSize) ? Math.min(Math.max(query.pageSize as number, 1), 200) : 25;
  const db = await getDb();
  const [total] = await db.select({ n: count() }).from(backupRuns);
  const rows = await db
    .select()
    .from(backupRuns)
    .orderBy(desc(backupRuns.startedAt), desc(backupRuns.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: rows.map(toRunView), total: total?.n ?? 0, page, pageSize };
}

export async function latestBackupRun(onlySucceeded = false): Promise<BackupRunView | null> {
  const db = await getDb();
  const row = (
    await db
      .select()
      .from(backupRuns)
      .where(onlySucceeded ? eq(backupRuns.status, "succeeded") : undefined)
      .orderBy(desc(backupRuns.startedAt), desc(backupRuns.id))
      .limit(1)
  )[0];
  return row ? toRunView(row) : null;
}

export async function isBackupRunning(): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(backupRuns).where(eq(backupRuns.status, "running"));
  return (row?.n ?? 0) > 0;
}
