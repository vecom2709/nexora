/**
 * Regressionstests fuer die Startpruefungen der Betriebsskripte (docs/INSTALLATION.md: ohne APP_SECRET
 * kein Produktivbetrieb) und fuer den Ablauf von scripts/restore.sh (Datenbank wird vor dem Einspielen
 * geleert, kein pg_restore --clean mehr).
 *
 * Die Skripte werden als eigene Prozesse gestartet, so wie systemd bzw. der Betreiber sie aufruft.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MESSAGE = "APP_SECRET fehlt oder ist kuerzer als 32 Zeichen.";
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Arbeitsverzeichnis ohne .env, damit kein Geheimnis des Entwicklungsrechners hineinspielt. */
function emptyWorkdir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "shop-startup-"));
  tempDirs.push(dir);
  return dir;
}

/**
 * Startet ein scripts/*.ts wie in Variante C: node --conditions=react-server --import tsx.
 * tsx wird ueber den absoluten Pfad geladen, weil das Arbeitsverzeichnis ausserhalb des Projekts liegen kann.
 */
function runScript(script: string, env: Record<string, string>, cwd: string) {
  const { APP_SECRET: _ignored, ...base } = process.env;
  const tsxLoader = pathToFileURL(path.join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;
  return spawnSync(process.execPath, ["--conditions=react-server", "--import", tsxLoader, path.join(ROOT, "scripts", script)], {
    cwd,
    // Nur die hier gesetzten Variablen zaehlen, keine lokale .env des Entwicklers (scripts/load-env.ts).
    env: { ...base, NEXORA_SKIP_DOTENV: "1", ...env },
    encoding: "utf8",
    timeout: 120_000,
  });
}

describe("scripts/worker.ts", () => {
  it("bricht im Produktivmodus ohne APP_SECRET sofort mit der dokumentierten Meldung ab", () => {
    const result = runScript("worker.ts", { NODE_ENV: "production", DATABASE_URL: "pglite:memory" }, emptyWorkdir());
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("worker_crashed");
    expect(result.stderr).toContain(MESSAGE);
    // Vor der Pruefung darf der Worker nicht angelaufen sein.
    expect(result.stdout).not.toContain("worker_started");
  });

  it("bricht im Produktivmodus auch bei einem zu kurzen APP_SECRET ab", () => {
    const result = runScript("worker.ts", { NODE_ENV: "production", APP_SECRET: "zu-kurz", DATABASE_URL: "pglite:memory" }, emptyWorkdir());
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(MESSAGE);
  });
});

describe("scripts/setup.ts", () => {
  // setup.ts sucht ./drizzle im Arbeitsverzeichnis: daher cwd = Projekt (die .env bleibt per NEXORA_SKIP_DOTENV aussen vor).
  it("endet im Produktivmodus ohne APP_SECRET nach der Statusliste mit Exit 1", () => {
    const result = runScript("setup.ts", { NODE_ENV: "production", DATABASE_URL: "pglite:memory" }, ROOT);
    expect(result.status).toBe(1);
    // Die Einrichtung selbst laeuft durch (idempotent); erst danach die Pflichtpruefung.
    expect(result.stdout).toContain("[1/4] Migrationen angewendet.");
    expect(result.stdout).toContain("[4/4] Grundkategorien: 13 angelegt");
    expect(result.stdout).toContain("[ ] APP_SECRET");
    expect(result.stderr).toContain(MESSAGE);
  });

  it("laeuft im Produktivmodus mit gueltigem APP_SECRET durch", () => {
    const secret = "x".repeat(32);
    const result = runScript("setup.ts", { NODE_ENV: "production", APP_SECRET: secret, DATABASE_URL: "pglite:memory" }, ROOT);
    expect(result.stderr).not.toContain(MESSAGE);
    expect(result.stdout).toContain("[x] APP_SECRET");
    expect(result.status).toBe(0);
  });
});

describe("scripts/restore.sh", () => {
  const script = path.join(ROOT, "scripts", "restore.sh");
  const source = readFileSync(script, "utf8");
  const hasBash = spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0;

  it("leert die Datenbank vor dem Einspielen und verwendet kein pg_restore --clean mehr", () => {
    // --clean loescht nur Objekte, die der Dump kennt; neuere Migrationen blieben stehen (Befund deploy-2).
    // Kommentarzeilen (die das Problem beschreiben) bleiben bei der Pruefung aussen vor.
    const code = source
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    expect(code).not.toMatch(/pg_restore[^\n]*--clean/);
    expect(code).not.toContain("--if-exists");
    expect(source).toContain("DROP SCHEMA IF EXISTS drizzle CASCADE");
    expect(source).toContain("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    // Beide PostgreSQL-Wege leeren vor dem pg_restore und sichern vorher den aktuellen Stand.
    const postgresBlock = source.slice(source.indexOf("\n  postgres)"), source.indexOf("\n  docker)"));
    const dockerBlock = source.slice(source.indexOf("\n  docker)"), source.indexOf("\n  pglite)"));
    for (const block of [postgresBlock, dockerBlock]) {
      const backupAt = block.indexOf("pre_restore_backup");
      const resetAt = block.indexOf("RESET_SQL");
      const restoreAt = block.indexOf("pg_restore", block.indexOf("confirm "));
      expect(backupAt).toBeGreaterThan(0);
      expect(resetAt).toBeGreaterThan(backupAt);
      expect(restoreAt).toBeGreaterThan(resetAt);
    }
  });

  it.skipIf(!hasBash)("ist syntaktisch gueltig und lehnt unbekannte Optionen ab, ohne etwas zu veraendern", () => {
    expect(spawnSync("bash", ["-n", script], { encoding: "utf8" }).status).toBe(0);

    const help = spawnSync("bash", [script, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--no-backup");
    expect(help.stdout).toContain("VOLLSTAENDIG ERSETZT");

    const unknown = spawnSync("bash", [script, "docker", script, "--falsch"], { encoding: "utf8" });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("Unbekannte Option: --falsch");

    const missingFile = spawnSync("bash", [script, "postgres"], { encoding: "utf8" });
    expect(missingFile.status).toBe(1);
    expect(missingFile.stderr).toContain("Sicherungsdatei fehlt");
  });
});
