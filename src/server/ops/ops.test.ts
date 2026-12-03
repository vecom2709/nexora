import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn() }));
vi.mock("@/server/email", () => ({ sendEmail: mocks.sendEmail }));

import type { Db } from "@/db";
import { closeDb, createTestDb } from "@/db/testing";
import { auditLog, backupRuns, errorEvents, jobs, sessions, settings, users } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { listRecurringTasks, listRegisteredJobTypes } from "@/server/jobs/registry";
import {
  captureError,
  captureException,
  countUnresolvedErrors,
  getOperationsOverview,
  latestHeartbeat,
  listBackofficeAccountSecurity,
  listBackofficeSessions,
  listBackupRuns,
  listErrors,
  listErrorSources,
  listFailedLogins,
  readHeartbeats,
  recordHeartbeat,
  resolveAllErrors,
  rotateBackups,
  runBackupWith,
  setErrorResolved,
  systemStatus,
  telegramState,
} from "./index";

let db: Db;
const tempDirs: string[] = [];
const savedEnv = { ...process.env };

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "nexora-ops-"));
  tempDirs.push(dir);
  return dir;
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await closeDb();
  process.env = savedEnv;
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.delete(errorEvents);
  await db.delete(backupRuns);
  await db.delete(jobs);
  await db.delete(sessions);
  await db.delete(auditLog);
  await db.delete(users);
  await db.delete(settings);
  for (const key of ["STRIPE_SECRET_KEY", "STRIPE_LIVE_MODE_CONFIRMED", "SMTP_HOST", "SMTP_FROM", "TELEGRAM_BOT_TOKEN", "DATABASE_URL", "BACKUP_DIR"]) {
    delete process.env[key];
  }
});

describe("Fehlerprotokoll", () => {
  it("gleicher Fehler wird gezaehlt statt dupliziert", async () => {
    // Fehler vor dem ersten await erzeugen: nach einem await faengt der Stack anders an (asynchroner Aufrufer).
    const lookup = (n: number) => new Error(`Bestellung ${n} nicht gefunden`);
    const [first, second, third] = [lookup(17), lookup(18), lookup(19)];
    await captureException("server", first, { path: "/admin/orders" });
    await captureException("server", second, { path: "/admin/orders" });
    await captureException("worker", third);
    const rows = await db.select().from(errorEvents);
    expect(rows).toHaveLength(2);
    const server = rows.find((r) => r.source === "server");
    expect(server?.count).toBe(2);
    expect(server?.context).toMatchObject({ path: "/admin/orders" });
    expect(rows.find((r) => r.source === "worker")?.count).toBe(1);
  });

  it("Zaehler, Zeitpunkte, Stufe und erneutes Oeffnen", async () => {
    await captureError({ source: "worker", level: "warning", message: "Feed langsam", stack: "Error\n    at a (src/x.ts:1:1)" });
    await captureError({ source: "worker", level: "fatal", message: "Feed langsam", stack: "Error\n    at a (src/x.ts:9:9)" });
    await captureError({ source: "worker", level: "warning", message: "Feed langsam", stack: "Error\n    at a (src/x.ts:5:5)" });
    const [row] = await db.select().from(errorEvents);
    expect(row?.count).toBe(3);
    expect(row?.level).toBe("fatal");
    expect(row!.lastSeenAt.getTime()).toBeGreaterThanOrEqual(row!.firstSeenAt.getTime());

    const resolved = await setErrorResolved(row!.id, true, null);
    expect(resolved.wasResolved).toBe(false);
    expect(await countUnresolvedErrors()).toBe(0);
    await captureError({ source: "worker", message: "Feed langsam", stack: "Error\n    at a (src/x.ts:1:1)" });
    const [again] = await db.select().from(errorEvents);
    expect(again?.resolvedAt).toBeNull();
    expect(again?.count).toBe(4);
  });

  it("speichert keine Geheimnisse und keine E-Mail-Adressen", async () => {
    await captureError({
      source: "server",
      message: "Versand an kunde@example.com fehlgeschlagen, Schluessel sk_test_abcdefghijklmnop",
      stack: "Error: x\n    at send (https://shop.example/api?token=geheimestoken:1:1)",
      context: { password: "pw123456", authorization: "Bearer abc", email: "kunde@example.com", orderId: "O-1" },
    });
    const [row] = await db.select().from(errorEvents);
    const all = JSON.stringify(row);
    expect(all).not.toContain("kunde@example.com");
    expect(all).not.toContain("sk_test_abcdefghijklmnop");
    expect(all).not.toContain("pw123456");
    expect(all).not.toContain("geheimestoken");
    expect(row?.context).toMatchObject({ orderId: "O-1" });
  });

  it("wirft nie - auch nicht innerhalb einer Transaktion (dort ist getDb() verboten)", async () => {
    await expect(
      db.transaction(async () => {
        await captureError({ source: "server", message: "in tx" });
      }),
    ).resolves.toBeUndefined();
    await expect(captureError({ source: undefined as unknown as string, message: undefined as unknown as string })).resolves.toBeUndefined();
    expect((await db.select().from(errorEvents)).some((r) => r.message === "in tx")).toBe(false);
  });

  it("Liste mit Filtern, Quellen und 'alle erledigen'", async () => {
    await captureError({ source: "server", message: "A" });
    await captureError({ source: "job:backup.run", message: "B" });
    await captureError({ source: "job:backup.run", message: "C" });
    const all = await listErrors({ pageSize: 2 });
    expect(all.total).toBe(3);
    expect(all.items).toHaveLength(2);
    const jobsOnly = await listErrors({ source: "job:backup.run" });
    expect(jobsOnly.total).toBe(2);
    const sources = await listErrorSources();
    expect(sources).toEqual(expect.arrayContaining([{ source: "job:backup.run", open: 2, total: 2 }]));
    expect(await resolveAllErrors(null, "job:backup.run")).toBe(2);
    expect((await listErrors({ resolved: false })).total).toBe(1);
    expect((await listErrors({ resolved: true })).total).toBe(2);
    await expect(listErrors({ pageSize: 1000 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(setErrorResolved("00000000-0000-4000-8000-000000000000", true, null)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Datensicherung", () => {
  it("sichert die eingebettete Datenbank im laufenden Betrieb und die Sicherung laesst sich wieder einlesen", async () => {
    await db.insert(settings).values({ key: "backup-probe", value: { marker: 4711 } });
    const dir = tempDir();
    const result = await runBackupWith("database", null, { dir, now: new Date("2026-12-02T10:00:00Z") });
    expect(result.status).toBe("succeeded");
    expect(result.error).toBeNull();
    expect(result.path).toBe(path.join(dir, "nexora-pglite-20261202-110000.tar.gz"));
    expect(existsSync(result.path!)).toBe(true);
    const checksum = readFileSync(`${result.path!}.sha256`, "utf8");
    expect(checksum).toMatch(/^[0-9a-f]{64} {2}nexora-pglite-20261202-110000\.tar\.gz\n$/);

    const [run] = await db.select().from(backupRuns).where(eq(backupRuns.id, result.backupRunId));
    expect(run?.status).toBe("succeeded");
    expect(run?.sizeBytes).toBeGreaterThan(0);
    expect(run?.finishedAt).not.toBeNull();

    // Wiederherstellungstest: Abzug in eine neue Datenbank laden und den Inhalt pruefen.
    const restored = new PGlite({ loadDataDir: new Blob([readFileSync(result.path!)]) });
    try {
      const probe = await restored.query<{ value: { marker: number } }>("select value from settings where key = 'backup-probe'");
      expect(probe.rows[0]?.value.marker).toBe(4711);
    } finally {
      await restored.close();
    }
  });

  it("verhindert parallele Laeufe und raeumt haengengebliebene auf", async () => {
    const dir = tempDir();
    await db.insert(backupRuns).values({ kind: "database", status: "running", startedAt: new Date() });
    await expect(runBackupWith("database", null, { dir })).rejects.toSatisfy((e: unknown) => e instanceof DomainError && e.code === "backup_running");

    await db.delete(backupRuns);
    await db.insert(backupRuns).values({ kind: "database", status: "running", startedAt: new Date(Date.now() - 7 * 3600_000) });
    const result = await runBackupWith("database", null, { dir });
    expect(result.status).toBe("succeeded");
    const runs = await db.select().from(backupRuns);
    expect(runs.find((r) => r.id !== result.backupRunId)?.status).toBe("failed");
  });

  it("Dateisicherung ohne Dateiablage: ehrlich fehlgeschlagen, protokolliert", async () => {
    const dir = tempDir();
    const result = await runBackupWith("files", null, { dir, filesDir: path.join(dir, "gibt-es-nicht"), mediaDir: path.join(dir, "auch-nicht") });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/Weder Dateiablage noch Medienbibliothek/);
    const [run] = await db.select().from(backupRuns);
    expect(run?.status).toBe("failed");
    const errors = await db.select().from(errorEvents);
    expect(errors.some((e) => e.source === "backup")).toBe(true);
  });

  it("vollstaendige Sicherung schreibt einen Ordner mit Datenbank und Dateien", async () => {
    const dir = tempDir();
    const files = path.join(tempDir(), "storage");
    await import("node:fs/promises").then((fs) => fs.mkdir(files, { recursive: true }));
    writeFileSync(path.join(files, "beleg.txt"), "Inhalt");
    const result = await runBackupWith("full", null, { dir, filesDir: files, mediaDir: path.join(dir, "keine-medien"), now: new Date("2026-12-02T10:00:00Z") });
    expect(result.status, result.error ?? "").toBe("succeeded");
    expect(path.basename(result.path!)).toBe("nexora-full-20261202-110000");
    expect(existsSync(path.join(result.path!, "nexora-pglite-20261202-110000.tar.gz"))).toBe(true);
    expect(existsSync(path.join(result.path!, "nexora-files-20261202-110000.tar.gz"))).toBe(true);
    const list = await listBackupRuns();
    expect(list.items[0]?.fileName).toBe("nexora-full-20261202-110000");
  });

  it("Dateisicherung enthaelt die Bilder der Medienbibliothek", async () => {
    const dir = tempDir();
    const media = path.join(tempDir(), "media");
    await import("node:fs/promises").then((fs) => fs.mkdir(media, { recursive: true }));
    const image = "0123456789abcdef0123456789abcdef.webp";
    writeFileSync(path.join(media, image), "RIFF");
    const result = await runBackupWith("files", null, { dir, filesDir: path.join(dir, "keine-ablage"), mediaDir: media, now: new Date("2026-12-02T10:00:00Z") });
    expect(result.status, result.error ?? "").toBe("succeeded");
    expect(path.basename(result.path!)).toBe("nexora-files-20261202-110000.tar.gz");
    const { execFileSync } = await import("node:child_process");
    const listing = execFileSync("tar", ["-tzf", path.basename(result.path!)], { cwd: dir, encoding: "utf8" });
    expect(listing.split(/\r?\n/)).toContain(`media/${image}`);
  });

  it("rotiert nur eigene Sicherungen und behaelt je Art die neuesten", async () => {
    const dir = tempDir();
    const old = new Date("2026-01-01T00:00:00Z");
    const names = [
      "nexora-db-20260101-000000.dump",
      "nexora-db-20260102-000000.dump",
      "nexora-db-20260103-000000.dump",
      "nexora-pglite-20260101-000000.tar.gz",
      "shop-db-20260101-000000.dump",
    ];
    for (const name of names) {
      writeFileSync(path.join(dir, name), "x");
      utimesSync(path.join(dir, name), old, old);
    }
    writeFileSync(path.join(dir, "nexora-db-20260101-000000.dump.sha256"), "x");
    const removed = await rotateBackups(dir, 14, 1, new Date("2026-12-01T00:00:00Z"));
    expect(removed.sort()).toEqual(["nexora-db-20260101-000000.dump", "nexora-db-20260102-000000.dump"]);
    expect(existsSync(path.join(dir, "nexora-db-20260103-000000.dump"))).toBe(true);
    expect(existsSync(path.join(dir, "nexora-pglite-20260101-000000.tar.gz"))).toBe(true);
    expect(existsSync(path.join(dir, "shop-db-20260101-000000.dump"))).toBe(true);
    expect(existsSync(path.join(dir, "nexora-db-20260101-000000.dump.sha256"))).toBe(false);
  });
});

describe("Jobs und wiederkehrende Aufgaben", () => {
  it("registriert backup.run und die Aufgaben ops.heartbeat / ops.daily_backup", async () => {
    expect(listRegisteredJobTypes()).toContain("backup.run");
    const tasks = listRecurringTasks().map((t) => t.name);
    expect(tasks).toEqual(expect.arrayContaining(["ops.heartbeat", "ops.daily_backup"]));
  });

  it("taegliche Sicherung erst ab 03:00 Uhr Rom und nur einmal je Tag", async () => {
    const task = listRecurringTasks().find((t) => t.name === "ops.daily_backup")!.task;
    await task(new Date("2026-12-02T01:30:00Z")); // 02:30 Rom
    expect(await db.select().from(jobs)).toHaveLength(0);
    await task(new Date("2026-12-02T02:05:00Z")); // 03:05 Rom
    await task(new Date("2026-12-02T09:00:00Z"));
    const queued = await db.select().from(jobs);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ type: "backup.run", dedupeKey: "backup.run:daily:2026-12-02" });
    // Vollsicherung: Datenbank plus Medienbibliothek.
    expect(queued[0]?.payload).toMatchObject({ kind: "full" });
  });

  it("Herzschlag von Worker und Einplanung", async () => {
    const now = new Date("2026-12-02T10:00:00Z");
    await recordHeartbeat("worker", "worker-a", new Date(now.getTime() - 10 * 60_000));
    await recordHeartbeat("scheduler", null, new Date(now.getTime() - 60_000));
    const beats = await readHeartbeats();
    expect(beats.worker?.id).toBe("worker-a");
    expect(latestHeartbeat(beats, now)).toMatchObject({ source: "scheduler", fresh: true });
    expect(latestHeartbeat({ worker: beats.worker, scheduler: null }, now).fresh).toBe(false);
    expect(latestHeartbeat({ worker: null, scheduler: null }, now)).toEqual({ at: null, source: null, fresh: false });
  });
});

describe("Systemstatus", () => {
  it("meldet Datenbank, Jobs, Verbindungen ehrlich und die letzte Sicherung", async () => {
    await captureError({ source: "server", message: "offen" });
    let status = await systemStatus();
    expect(status.database).toMatchObject({ ok: true, driver: "pglite" });
    expect(status.integrations).toEqual({ stripe: "not_connected", smtp: "not_connected", telegram: "not_connected" });
    expect(status.lastBackup).toBeNull();
    expect(status.unresolvedErrors).toBe(1);
    expect(status.jobs.missingHandlers.some((h) => h.type === "backup.run")).toBe(false);

    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_FROM = "shop@example.com";
    await runBackupWith("database", null, { dir: tempDir() });
    status = await systemStatus();
    expect(status.integrations.stripe).toBe("test");
    expect(status.integrations.smtp).toBe("connected");
    expect(status.lastBackup?.status).toBe("succeeded");

    process.env.STRIPE_SECRET_KEY = "sk_live_x";
    expect((await systemStatus()).integrations.stripe).toBe("not_connected");
  });

  it("Uebersicht mit Herzschlag, Version und Speicherplatz (soweit ermittelbar)", async () => {
    await recordHeartbeat("worker", "w1");
    const overview = await getOperationsOverview();
    expect(overview.processing.fresh).toBe(true);
    expect(overview.processing.source).toBe("worker");
    expect(overview.build.nodeVersion).toBe(process.version);
    expect(overview.build.version === null || typeof overview.build.version === "string").toBe(true);
    expect(overview.disk.data === null || overview.disk.data.totalBytes > 0).toBe(true);
    expect(Array.isArray(overview.extensionFailures)).toBe(true);
  });

  it("Telegram nur mit Token, Schalter und Chat-ID", () => {
    expect(telegramState("", true, "1")).toBe("not_connected");
    expect(telegramState("t", false, "1")).toBe("not_connected");
    expect(telegramState("t", true, " ")).toBe("not_connected");
    expect(telegramState("t", true, "123")).toBe("connected");
  });
});

describe("Sicherheit", () => {
  it("2FA-Status, aktive Sitzungen und fehlgeschlagene Anmeldungen der Verwaltungskonten", async () => {
    const now = new Date();
    const [owner, support, customer] = await db
      .insert(users)
      .values([
        { email: "owner@nexora.example", role: "owner", totpEnabledAt: now, passwordHash: "x" },
        { email: "support@nexora.example", role: "support", passwordHash: "x" },
        { email: "kunde@nexora.example", role: "customer", passwordHash: "x" },
      ])
      .returning();
    await db.insert(sessions).values([
      { tokenHash: "a", userId: owner!.id, expiresAt: new Date(now.getTime() + 3600_000), mfaVerified: true, ip: "10.0.0.1" },
      { tokenHash: "b", userId: owner!.id, expiresAt: new Date(now.getTime() - 1000) },
      { tokenHash: "c", userId: customer!.id, expiresAt: new Date(now.getTime() + 3600_000) },
    ]);
    await db.insert(auditLog).values([
      { action: "auth.login", entity: "user", entityId: owner!.id },
      { action: "auth.login_failed", entity: "user", entityId: support!.id, data: { failures: 3 }, ip: "203.0.113.5" },
      { action: "auth.account_locked", entity: "user", entityId: support!.id, data: { failures: 8 } },
      { action: "settings.shop_updated", entity: "settings" },
    ]);

    const accounts = await listBackofficeAccountSecurity(now);
    expect(accounts.map((a) => a.email)).toEqual(["owner@nexora.example", "support@nexora.example"]);
    expect(accounts[0]).toMatchObject({ mfaEnabled: true, activeSessions: 1, active: true });
    expect(accounts[0]?.lastLoginAt).toBeInstanceOf(Date);
    expect(accounts[1]).toMatchObject({ mfaEnabled: false, activeSessions: 0, lastLoginAt: null });

    const active = await listBackofficeSessions(now);
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ email: "owner@nexora.example", ip: "10.0.0.1" });

    const failed = await listFailedLogins({ now });
    expect(failed.map((f) => f.action).sort()).toEqual(["auth.account_locked", "auth.login_failed"]);
    expect(failed.find((f) => f.action === "auth.login_failed")).toMatchObject({ email: "support@nexora.example", failures: 3, ip: "203.0.113.5" });
  });
});
