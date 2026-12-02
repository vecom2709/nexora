/**
 * Regressionstests fuer die Betriebsskripte (Befunde N6, Gruppe Betrieb: C27-C34).
 *
 * Die Skripte laufen in einem Wegwerf-Projektordner. docker und scripts/healthcheck.mjs sind dort durch
 * Attrappen ersetzt: docker protokolliert seine Aufrufe, der Healthcheck endet mit FAKE_ALIVE (0 = Shop laeuft).
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const hasBash = spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0;
/** Cygwin/Git-Bash verstehen C:/..., aber dirname trennt nicht an Backslashes. */
const posix = (p: string) => p.replace(/\\/g, "/");

const FAKE_DOCKER = [
  "#!/usr/bin/env bash",
  `printf '%s\\n' "$*" >>"$FAKE_DOCKER_LOG"`,
  `case "$*" in`,
  `  "compose ps -q db") echo db123 ;;`,
  `  "volume ls"*) if [ -n "\${FAKE_VOLUME:-}" ]; then echo "$FAKE_VOLUME"; fi ;;`,
  `  *pg_dump*) echo "pg_dump: Kein Platz auf dem Datentraeger" >&2; exit 1 ;;`,
  `  *"pg_restore --list"*) cat >/dev/null ;;`,
  "esac",
  "exit 0",
  "",
].join("\n");
const FAKE_HEALTHCHECK = `process.exitCode = Number(process.env.FAKE_ALIVE ?? "1");\n`;

interface Sandbox {
  root: string;
  bin: string;
  log: string;
}

function sandbox(files: string[]): Sandbox {
  const root = mkdtempSync(path.join(tmpdir(), "shop-ops-"));
  tempDirs.push(root);
  mkdirSync(path.join(root, "scripts"));
  for (const file of files) copyFileSync(path.join(ROOT, file), path.join(root, file));
  writeFileSync(path.join(root, "scripts", "healthcheck.mjs"), FAKE_HEALTHCHECK);
  const bin = path.join(root, "fake-bin");
  mkdirSync(bin);
  const docker = path.join(bin, "docker");
  writeFileSync(docker, FAKE_DOCKER);
  chmodSync(docker, 0o755);
  spawnSync("bash", ["-c", `chmod +x "${posix(docker)}"`]);
  return { root, bin, log: path.join(root, "docker.log") };
}

function runBash(box: Sandbox, script: string, args: string[], env: Record<string, string> = {}) {
  const base: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    "BACKUP_DIR",
    "BACKUP_KEEP_DAYS",
    "BACKUP_KEEP_MIN",
    "DATABASE_URL",
    "PGLITE_DIR",
    "PGLITE_DB_DIR",
    "ENV_FILE",
    "COMPOSE_PROJECT_NAME",
  ]) {
    delete base[key];
  }
  const pathKey = Object.keys(base).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  base[pathKey] = [box.bin, path.dirname(process.execPath), base[pathKey] ?? ""].join(path.delimiter);
  return spawnSync("bash", [posix(path.join(box.root, script)), ...args], {
    cwd: box.root,
    env: { ...base, FAKE_DOCKER_LOG: posix(box.log), ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
}

const dockerLog = (box: Sandbox) => (existsSync(box.log) ? readFileSync(box.log, "utf8") : "");

describe(".env.example (C27, C29)", () => {
  const active = readFileSync(path.join(ROOT, ".env.example"), "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"));

  it("enthaelt keine aktiven Zeilen, die Vorgaben von systemd bzw. dem Docker-Build ueberdecken", () => {
    // systemd: EnvironmentFile hat Vorrang vor Environment=BACKUP_DIR=/var/backups/shop - auch ein leerer Wert.
    // Compose: env_file hat Vorrang vor ENV NEXORA_COMMIT=${GIT_COMMIT} des Images.
    for (const key of ["BACKUP_DIR", "NEXORA_FILES_DIR", "NEXORA_COMMIT"]) {
      expect(active.some((line) => line.startsWith(`${key}=`))).toBe(false);
    }
  });

  it("install.sh uebernimmt NEXORA_COMMIT und BACKUP_DIR nicht in die erzeugte .env", () => {
    const source = readFileSync(path.join(ROOT, "install.sh"), "utf8");
    const filter = source.split("\n").find((line) => line.includes("grep -vE") && line.includes(".env.example"));
    expect(filter).toBeDefined();
    expect(filter).toContain("NEXORA_COMMIT");
    expect(filter).toContain("BACKUP_DIR");
  });

  it("Variante C nennt BACKUP_DIR=/var/backups/shop als Pflichtwert der .env", () => {
    const doc = readFileSync(path.join(ROOT, "docs", "INSTALLATION.md"), "utf8");
    expect(doc).toContain("| `BACKUP_DIR` | **`/var/backups/shop`**");
  });
});

describe.skipIf(!hasBash)("install.sh --check (C28, C34)", () => {
  const installBox = () => sandbox(["install.sh", "docker-compose.yml", ".env.example"]);

  function withEnv(box: Sandbox, extra = "") {
    writeFileSync(
      path.join(box.root, ".env"),
      `APP_SECRET=${"s".repeat(40)}\nCRON_SECRET=abc\nPOSTGRES_PASSWORD=pw\nSHOP_DOMAIN=alt.example.com\n${extra}`,
    );
  }

  it("ist syntaktisch gueltig und nennt --check in der Hilfe", () => {
    expect(spawnSync("bash", ["-n", posix(path.join(ROOT, "install.sh"))]).status).toBe(0);
    const help = runBash(installBox(), "install.sh", ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--check");
  });

  it("bricht ohne .env ab, wenn das Datenbank-Volume einer frueheren Installation existiert", () => {
    const box = installBox();
    const result = runBash(box, "install.sh", ["--check", "--domain", "shop.example.com", "--email", "a@example.com"], {
      FAKE_VOLUME: "shop_db-data",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Datenbank-Volume shop_db-data");
    expect(result.stderr).toContain("docker compose down -v");
    expect(dockerLog(box)).toContain("label=com.docker.compose.project=shop");
    expect(existsSync(path.join(box.root, ".env"))).toBe(false);
  });

  it("laesst ohne .env und ohne altes Volume den Trockenlauf durch, ohne eine .env zu schreiben", () => {
    const box = installBox();
    const result = runBash(box, "install.sh", ["--check", "--domain", "https://Shop.Example.com/", "--email", "a@example.com"]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Verwendete Domain: shop.example.com");
    expect(existsSync(path.join(box.root, ".env"))).toBe(false);
  });

  it("verwendet bei vorhandener .env keine abweichende --domain, sondern bricht mit Hinweis ab", () => {
    const box = installBox();
    withEnv(box, "ACME_EMAIL=a@example.com\n");
    const other = runBash(box, "install.sh", ["--check", "--domain", "neu.example.com"]);
    expect(other.status).toBe(1);
    expect(other.stderr).toContain("SHOP_DOMAIN und APP_URL in der .env aendern");

    const same = runBash(box, "install.sh", ["--check", "--domain", "ALT.example.com"]);
    expect(same.status).toBe(0);
    expect(same.stdout).toContain("Verwendete Domain: alt.example.com");
  });

  it("empfiehlt bei fehlendem Schluessel nicht mehr, die .env zu entfernen", () => {
    const box = installBox();
    withEnv(box);
    const result = runBash(box, "install.sh", ["--check"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ACME_EMAIL fehlt");
    expect(result.stderr).not.toContain("entfernen");
  });
});

describe.skipIf(!hasBash)("scripts/backup.sh liest BACKUP_* aus der .env (C33)", () => {
  it("prueft BACKUP_KEEP_DAYS aus der .env", () => {
    const box = sandbox(["scripts/backup.sh"]);
    writeFileSync(path.join(box.root, ".env"), "BACKUP_KEEP_DAYS=abc\n");
    const result = runBash(box, "scripts/backup.sh", ["pglite"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("BACKUP_KEEP_DAYS muss eine ganze Zahl sein.");
  });

  it("schreibt nach BACKUP_DIR aus der .env", () => {
    const box = sandbox(["scripts/backup.sh"]);
    const nas = path.join(box.root, "nas");
    mkdirSync(path.join(box.root, ".data", "pg"), { recursive: true });
    writeFileSync(path.join(box.root, ".data", "pg", "PG_VERSION"), "17\n");
    writeFileSync(path.join(box.root, ".env"), `BACKUP_DIR=${posix(nas)}\nBACKUP_KEEP_DAYS=30\n`);
    const result = runBash(box, "scripts/backup.sh", ["pglite"], { FAKE_ALIVE: "1" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(readdirSync(nas).some((name) => /^shop-pglite-.*\.tar\.gz$/.test(name))).toBe(true);
    expect(existsSync(path.join(box.root, "backups"))).toBe(false);
  });
});

describe.skipIf(!hasBash)("scripts/restore.sh (C30, C32)", () => {
  function pgliteBox() {
    const box = sandbox(["scripts/restore.sh"]);
    const live = path.join(box.root, ".data", "pg");
    mkdirSync(live, { recursive: true });
    writeFileSync(path.join(live, "PG_VERSION"), "live\n");
    const src = path.join(box.root, "dump-src");
    mkdirSync(src);
    writeFileSync(path.join(src, "PG_VERSION"), "sicherung\n");
    const tar = spawnSync("bash", ["-c", `cd "${posix(src)}" && tar -czf ../nexora-pglite-test.tar.gz PG_VERSION`], {
      encoding: "utf8",
    });
    expect(tar.status).toBe(0);
    return { box, live, archive: posix(path.join(box.root, "nexora-pglite-test.tar.gz")) };
  }

  it.each([["./.data/pg"], [".data/pg/"], [".data/x/../pg"]])(
    "pglite-dump: prueft auch bei PGLITE_DB_DIR=%s, ob der Shop laeuft, und laesst die Daten stehen",
    (target) => {
      const { box, live, archive } = pgliteBox();
      const result = runBash(box, "scripts/restore.sh", ["pglite-dump", archive, "--yes"], {
        FAKE_ALIVE: "0",
        PGLITE_DB_DIR: target,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Der Shop laeuft noch");
      expect(readFileSync(path.join(live, "PG_VERSION"), "utf8")).toBe("live\n");
    },
  );

  it("pglite-dump: schuetzt auch das Verzeichnis aus DATABASE_URL=pglite:<Pfad> in der .env", () => {
    const { box, archive } = pgliteBox();
    const custom = path.join(box.root, "srv", "pg");
    mkdirSync(custom, { recursive: true });
    writeFileSync(path.join(custom, "PG_VERSION"), "live\n");
    writeFileSync(path.join(box.root, ".env"), `DATABASE_URL=pglite:${posix(custom)}\n`);
    const result = runBash(box, "scripts/restore.sh", ["pglite-dump", archive, "--yes"], {
      FAKE_ALIVE: "0",
      PGLITE_DB_DIR: `${posix(custom)}/`,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Der Shop laeuft noch");
    expect(readFileSync(path.join(custom, "PG_VERSION"), "utf8")).toBe("live\n");
  });

  it("pglite-dump: ein anderes Testziel darf neben dem laufenden Shop entstehen", () => {
    const { box, live, archive } = pgliteBox();
    const result = runBash(box, "scripts/restore.sh", ["pglite-dump", archive, "--yes"], {
      FAKE_ALIVE: "0",
      PGLITE_DB_DIR: "test-ziel/pg",
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(readFileSync(path.join(box.root, "test-ziel", "pg", "PG_VERSION"), "utf8")).toBe("sicherung\n");
    expect(readFileSync(path.join(live, "PG_VERSION"), "utf8")).toBe("live\n");
  });

  it("docker: scheitert die Vorab-Sicherung, startet das Skript app und worker wieder und leert nichts", () => {
    const box = sandbox(["scripts/restore.sh", "scripts/backup.sh", "docker-compose.yml"]);
    const dump = path.join(box.root, "shop-db-test.dump");
    writeFileSync(dump, "PGDMP-Attrappe");
    const result = runBash(box, "scripts/restore.sh", ["docker", posix(dump), "--yes"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Die Sicherung des aktuellen Standes ist fehlgeschlagen");
    const log = dockerLog(box);
    const stopAt = log.indexOf("compose stop app worker");
    const startAt = log.indexOf("compose start app worker");
    expect(stopAt).toBeGreaterThanOrEqual(0);
    expect(startAt).toBeGreaterThan(stopAt);
    expect(log).not.toContain("RESET_SQL");
  });
});

describe("scripts/healthcheck.mjs --alive (C31)", () => {
  const script = path.join(ROOT, "scripts", "healthcheck.mjs");

  function runHealthcheck(url: string): Promise<number | null> {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [script, "--alive", "--quiet", url], {
        env: { ...process.env, HEALTHCHECK_TIMEOUT_MS: "300" },
        stdio: "ignore",
      });
      child.on("exit", (code) => resolve(code));
    });
  }

  it("meldet einen Server, der die Verbindung annimmt, aber nicht antwortet, als erreichbar", async () => {
    const sockets: Socket[] = [];
    // Nimmt an und antwortet nie - wie ein Shop, dessen Ereignisschleife PGlite blockiert.
    const server = createServer((socket) => {
      sockets.push(socket);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      expect(await runHealthcheck(`http://127.0.0.1:${port}`)).toBe(0);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("meldet einen geschlossenen Port als nicht erreichbar", async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(await runHealthcheck(`http://127.0.0.1:${port}`)).toBe(1);
  });
});
