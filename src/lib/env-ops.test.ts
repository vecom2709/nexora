import { afterEach, describe, expect, it } from "vitest";
import { env } from "./env";

const KEYS = ["BACKUP_DIR", "BACKUP_KEEP_DAYS", "BACKUP_KEEP_MIN", "NEXORA_FILES_DIR", "NEXORA_COMMIT"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("Betriebsvariablen (Datensicherung, Dateiablage, Build)", () => {
  it("Standardwerte ohne Angabe", () => {
    for (const key of KEYS) delete process.env[key];
    expect(env()).toMatchObject({ BACKUP_DIR: "", BACKUP_KEEP_DAYS: 14, BACKUP_KEEP_MIN: 7, NEXORA_FILES_DIR: "", NEXORA_COMMIT: "" });
  });

  it("uebernimmt gueltige Werte", () => {
    process.env.BACKUP_DIR = "/var/backups/shop";
    process.env.BACKUP_KEEP_DAYS = "30";
    process.env.BACKUP_KEEP_MIN = " 3 ";
    process.env.NEXORA_COMMIT = "abc1234";
    expect(env()).toMatchObject({ BACKUP_DIR: "/var/backups/shop", BACKUP_KEEP_DAYS: 30, BACKUP_KEEP_MIN: 3, NEXORA_COMMIT: "abc1234" });
  });

  it("leere oder ungueltige Zahlen fallen auf den Standard zurueck und brechen den Start nicht ab", () => {
    process.env.BACKUP_KEEP_DAYS = "";
    process.env.BACKUP_KEEP_MIN = "viele";
    expect(env()).toMatchObject({ BACKUP_KEEP_DAYS: 14, BACKUP_KEEP_MIN: 7 });
    process.env.BACKUP_KEEP_DAYS = "-5";
    expect(env().BACKUP_KEEP_DAYS).toBe(14);
  });
});
