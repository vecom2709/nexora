/**
 * Dauerlaeufer fuer die Job-Warteschlange: `npm run worker`.
 * Verarbeitet alle 5 s faellige Jobs und plant jede Minute wiederkehrende Aufgaben ein.
 * Ausgabe: eine JSON-Zeile je Ereignis. Beendet sich sauber bei SIGINT/SIGTERM.
 *
 * Betrieb (Modul ops): Bei jeder Einplanungsrunde schreibt der Worker seinen Herzschlag (Systemstatus in der
 * Verwaltung); Fehler der Einplanung, der Verarbeitung und Abstuerze landen zusaetzlich im Fehlerprotokoll.
 */
import "./load-env"; // zuerst: .env laden
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import * as nodeModule from "node:module";

const POLL_INTERVAL_MS = 5_000;
const SCHEDULE_INTERVAL_MS = 60_000;
const BATCH_LIMIT = 20;

function log(level: "info" | "error", msg: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

function describe(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/*
 * Die Servermodule importieren das Markerpaket "server-only", das ausserhalb von Next.js
 * (ohne die Bedingung "react-server") absichtlich einen Fehler wirft. Der Worker ist Servercode,
 * daher wird der Marker hier auf ein leeres Modul aufgeloest.
 */
function allowServerOnlyImports(): void {
  if (process.execArgv.some((arg) => arg.includes("react-server")) || (process.env.NODE_OPTIONS ?? "").includes("react-server")) return;
  if (typeof nodeModule.registerHooks !== "function") {
    throw new Error("Diese Node-Version kennt module.registerHooks nicht. Starte den Worker mit: tsx --conditions=react-server scripts/worker.ts");
  }
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "server-only") return { url: "data:text/javascript,export{};", format: "module", shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
}

/** Wie Next.js: .env.local hat Vorrang vor .env; bereits gesetzte Variablen bleiben unveraendert. */
function loadEnvFiles(): void {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

/**
 * Startpruefung: Der Worker entschluesselt Lieferanten-Zugangsdaten (Feed-Abgleich) mit einem Schluessel
 * aus APP_SECRET. Fehlt das Geheimnis im Produktivbetrieb, soll das sofort beim Start auffallen
 * (docs/INSTALLATION.md, docs/BETRIEB.md) und nicht erst beim ersten betroffenen Job.
 */
async function assertProductionSecrets(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;
  const { appSecret } = await import("../src/lib/env");
  appSecret();
}

/** Wird gesetzt, sobald die Servermodule geladen sind; meldet einen Absturz an das Fehlerprotokoll. */
let crashReporter: ((err: unknown) => Promise<void>) | null = null;

async function main(): Promise<void> {
  loadEnvFiles();
  allowServerOnlyImports();
  await assertProductionSecrets();
  const { runDueJobs, scheduleRecurring } = await import("../src/server/jobs/index");
  const { closeDb } = await import("../src/db/index");
  const { captureException } = await import("../src/server/ops/errors");
  const { recordHeartbeat } = await import("../src/server/ops/heartbeat");
  crashReporter = (err) => captureException("worker", err, { phase: "crash" }, "fatal");

  const workerId = `worker-${hostname()}-${process.pid}`;
  const stop = new AbortController();
  let signals = 0;
  const onSignal = (signal: NodeJS.Signals) => {
    signals += 1;
    if (signals > 1) {
      log("error", "worker_forced_exit", { signal });
      process.exit(1);
    }
    log("info", "worker_stopping", { signal });
    stop.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  /** Wartet, bricht aber sofort ab, sobald der Worker beendet werden soll. */
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      if (stop.signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        stop.signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      stop.signal.addEventListener("abort", done, { once: true });
    });

  log("info", "worker_started", { workerId, pollIntervalMs: POLL_INTERVAL_MS, scheduleIntervalMs: SCHEDULE_INTERVAL_MS });
  let lastSchedule = 0;

  while (!stop.signal.aborted) {
    if (Date.now() - lastSchedule >= SCHEDULE_INTERVAL_MS) {
      lastSchedule = Date.now();
      await recordHeartbeat("worker", workerId);
      try {
        await scheduleRecurring();
      } catch (err) {
        log("error", "schedule_failed", { error: describe(err) });
        await captureException("worker", err, { phase: "schedule", workerId });
      }
    }

    let processed = 0;
    try {
      processed = await runDueJobs({ limit: BATCH_LIMIT, workerId });
      if (processed > 0) log("info", "jobs_processed", { count: processed });
    } catch (err) {
      log("error", "run_failed", { error: describe(err) });
      await captureException("worker", err, { phase: "run", workerId });
    }

    // Volle Charge: es wartet vermutlich mehr - ohne Pause weiterarbeiten.
    if (processed < BATCH_LIMIT) await sleep(POLL_INTERVAL_MS);
  }

  // Der laufende Durchgang ist an dieser Stelle abgeschlossen; kein Job bleibt halb verarbeitet zurueck.
  await closeDb();
  log("info", "worker_stopped", { workerId });
}

main().then(
  () => process.exit(0),
  async (err: unknown) => {
    log("error", "worker_crashed", { error: describe(err) });
    if (crashReporter) await crashReporter(err).catch(() => undefined);
    process.exit(1);
  },
);
