import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, createTestDb } from "@/db/testing";
import { updateSettings } from "@/server/settings";
import { backupDirectoryWarning } from "./backup";
import { recordHeartbeat } from "./heartbeat";
import { getOperationsOverview, systemStatus } from "./status";

const ENV = ["TELEGRAM_BOT_TOKEN", "NEXORA_COMMIT"] as const;
const saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));

beforeEach(async () => {
  await createTestDb();
  for (const key of ENV) delete process.env[key];
});
afterAll(async () => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await closeDb();
});

describe("SystemStatus (Vertrag) mit Speicher, Build und Herzschlag", () => {
  it("liefert disk, build und heartbeat; Uebersicht verwendet dieselben Werte", async () => {
    process.env.NEXORA_COMMIT = "0123456789abcdef";
    await recordHeartbeat("worker", "w1");
    const status = await systemStatus();
    expect(status.build).toMatchObject({ commit: "0123456789ab", nodeVersion: process.version });
    expect(status.heartbeat).toMatchObject({ source: "worker", fresh: true });
    expect(status.heartbeat.lastBeatAt).toBeInstanceOf(Date);
    expect(status.disk.data === null || status.disk.data.totalBytes > 0).toBe(true);
    expect(status.disk.backups === null || status.disk.backups.totalBytes > 0).toBe(true);

    const overview = await getOperationsOverview();
    expect(overview.processing).toEqual(overview.heartbeat);
    expect(overview.build.commit).toBe("0123456789ab");
  });

  it("warnt in Produktion ohne BACKUP_DIR im Systemstatus statt still in den Projektordner zu sichern", async () => {
    expect(backupDirectoryWarning({ NODE_ENV: "production", BACKUP_DIR: "" })).toBe("backup_dir_not_configured");
    expect(backupDirectoryWarning({ NODE_ENV: "production", BACKUP_DIR: "   " })).toBe("backup_dir_not_configured");
    expect(backupDirectoryWarning({ NODE_ENV: "production" })).toBe("backup_dir_not_configured");
    expect(backupDirectoryWarning({ NODE_ENV: "production", BACKUP_DIR: "/srv/backups" })).toBeNull();
    expect(backupDirectoryWarning({ NODE_ENV: "development", BACKUP_DIR: "" })).toBeNull();

    // Testumgebung: kein Hinweis.
    expect((await getOperationsOverview()).warnings).toEqual([]);

    const savedEnv = { NODE_ENV: process.env.NODE_ENV, BACKUP_DIR: process.env.BACKUP_DIR };
    const mutableEnv = process.env as Record<string, string | undefined>;
    try {
      mutableEnv.NODE_ENV = "production";
      delete mutableEnv.BACKUP_DIR;
      const overview = await getOperationsOverview();
      expect(overview.warnings).toHaveLength(1);
      expect(overview.warnings[0]).toMatchObject({ code: "backup_dir_not_configured" });
      expect(overview.warnings[0]!.message).toContain(overview.backupDir);
      mutableEnv.BACKUP_DIR = "/srv/nexora-backups";
      expect((await getOperationsOverview()).warnings).toEqual([]);
    } finally {
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete mutableEnv[key];
        else mutableEnv[key] = value;
      }
    }
  });

  it("Commit nur als Hexwert, sonst unbekannt", async () => {
    process.env.NEXORA_COMMIT = "kein commit";
    expect((await systemStatus()).build.commit).toBeNull();
  });

  it("Telegram-Zustand kommt aus dem Modul notify (Token und Chat-ID)", async () => {
    await updateSettings({ notifications: { telegramChatId: "12345", telegramEnabled: true } });
    expect((await systemStatus()).integrations.telegram).toBe("not_connected");
    process.env.TELEGRAM_BOT_TOKEN = "123:abc";
    expect((await systemStatus()).integrations.telegram).toBe("connected");
  });
});
