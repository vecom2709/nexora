/**
 * Ersteinrichtung (idempotent, beliebig oft ausfuehrbar):
 *   1. ausstehende Migrationen anwenden,
 *   2. EU-Umsatzsteuersaetze eintragen (tax.seedVatRates; gepflegte Zeilen bleiben unveraendert),
 *   3. Standard-Einstellungen anlegen, falls noch keine vorhanden sind,
 *   4. die 13 Grundkategorien anlegen (einmalig; gepflegte oder geloeschte Kategorien bleiben unberuehrt),
 *      danach die erste Compliance-Pruefung fuer noch nie gepruefte Produkte (sonst bleiben sie im Shop unsichtbar;
 *      scheitert sie, wird der Job compliance.recheck eingereiht).
 * Danach wird ausgegeben, was bis zum ersten Verkauf noch fehlt. Es werden KEINE Beispieldaten angelegt
 * (Kategorien sind Strukturdaten ohne Produkte).
 * Mit NODE_ENV=production endet das Skript mit Exit 1, wenn APP_SECRET fehlt oder kuerzer als 32 Zeichen ist
 * (gleiche Regel wie beim Start von Shop und Worker).
 *
 *   npm run setup
 */
import "./load-env"; // zuerst: .env laden
import { spawnSync } from "node:child_process";

const SERVER_CONDITION = "react-server";
/** Gleicher Wortlaut wie src/lib/env.ts (appSecret), damit die Fehlersuche in docs/BETRIEB.md greift. */
const MISSING_APP_SECRET_MESSAGE = "APP_SECRET fehlt oder ist kuerzer als 32 Zeichen.";

/** Servermodule importieren "server-only"; ausserhalb von Next braucht Node dafuer die Bedingung react-server. */
function hasServerCondition(): boolean {
  const flags = [...process.execArgv, ...(process.env.NODE_OPTIONS ?? "").split(/\s+/)];
  return flags.some(
    (flag, i) =>
      flag === `--conditions=${SERVER_CONDITION}` ||
      flag === `-C=${SERVER_CONDITION}` ||
      ((flag === "--conditions" || flag === "-C") && flags[i + 1] === SERVER_CONDITION),
  );
}

function rerunWithServerCondition(): never {
  const result = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --conditions=${SERVER_CONDITION}`.trim() },
  });
  if (result.error) {
    console.error(`Neustart mit --conditions=${SERVER_CONDITION} fehlgeschlagen: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

async function main(): Promise<void> {
  const { eq } = await import("drizzle-orm");
  const { closeDb, getDb } = await import("../src/db/index");
  const { runMigrations } = await import("../src/db/migrate");
  const { settings: settingsTable, vatRates } = await import("../src/db/schema");
  const { updateSettings } = await import("../src/server/settings/index");
  const { getSetupStatus, runInitialComplianceCheck } = await import("../src/server/settings/status");
  const { seedVatRates } = await import("../src/server/tax/index");
  const { seedCategories } = await import("../src/server/catalog/seed-categories");

  try {
    // Gleiche Regel wie src/db/index.ts: postgres(ql):// = Server, "pglite:<Pfad>" bzw. leer = eingebettete Datenbank.
    const url = process.env.DATABASE_URL?.trim() ?? "";
    const target = /^postgres(ql)?:\/\//.test(url)
      ? "PostgreSQL (DATABASE_URL)"
      : `eingebettete Datenbank (PGlite, ${url.startsWith("pglite:") ? url.slice("pglite:".length) : "./.data/pg"})`;
    console.log(`Datenbank: ${target}`);

    await runMigrations();
    console.log("[1/4] Migrationen angewendet.");

    const db = await getDb();
    const before = (await db.select({ country: vatRates.country }).from(vatRates)).length;
    await seedVatRates();
    const after = (await db.select({ country: vatRates.country }).from(vatRates)).length;
    console.log(`[2/4] Umsatzsteuersaetze: ${after} Zeilen${after > before ? ` (${after - before} neu eingetragen)` : " (unveraendert)"}.`);

    const existing = await db.select({ key: settingsTable.key }).from(settingsTable).where(eq(settingsTable.key, "shop")).limit(1);
    if (existing.length === 0) {
      // Leerer Patch: schreibt die Standardwerte des Einstellungsschemas als erste Zeile.
      await updateSettings({});
      console.log("[3/4] Standard-Einstellungen angelegt (regime forfettario, Preise inkl. IVA, Lieferung in alle EU-Laender).");
    } else {
      console.log("[3/4] Einstellungen vorhanden (unveraendert).");
    }

    const seeded = await seedCategories();
    console.log(
      seeded.alreadySeeded
        ? "[4/4] Grundkategorien bereits eingespielt (unveraendert)."
        : `[4/4] Grundkategorien: ${seeded.created} angelegt, ${seeded.skipped} bereits vorhanden.`,
    );

    // Erste Compliance-Pruefung: ungepruefte Produkte (Status "missing") waeren im Shop unsichtbar und nicht kaufbar.
    const compliance = await runInitialComplianceCheck();
    if (compliance.mode === "checked") {
      console.log(
        `      Compliance-Pruefung: ${compliance.checked} Produkt(e) geprueft - ${compliance.ok} in Ordnung, ${compliance.missing} mit fehlenden Angaben, ${compliance.blocked} gesperrt.`,
      );
    } else if (compliance.mode === "queued") {
      console.log(
        `      Compliance-Pruefung fehlgeschlagen (${compliance.error}); Job compliance.recheck fuer ${compliance.pending} Produkt(e) eingereiht (Worker bzw. Cron).`,
      );
    } else {
      console.log("      Compliance-Pruefung: keine ungeprueften Produkte.");
    }

    const status = await getSetupStatus();
    const open = status.items.filter((item) => !item.done);
    console.log("");
    console.log("Stand der Einrichtung:");
    for (const item of status.items) {
      const mark = item.done ? "[x]" : item.required ? "[ ]" : "[~]";
      console.log(`  ${mark} ${item.label}${item.hint ? ` - ${item.hint}` : ""}`);
    }
    console.log("");
    if (open.length === 0) {
      console.log("Alles eingerichtet.");
    } else {
      const requiredOpen = open.filter((item) => item.required).length;
      console.log(`Noch offen: ${requiredOpen} Pflichtschritt(e), ${open.length - requiredOpen} Empfehlung(en).  [ ] = Pflicht, [~] = empfohlen`);
      console.log("Gefuehrte Einrichtung mit Fortschritt: Verwaltung -> Installation Center (/admin/setup). Administratorkonto: npm run admin:create.");
      console.log("Stripe, SMTP, APP_SECRET, CRON_SECRET: Umgebungsvariablen laut .env.example.");
    }
    if (status.stripeMode === "test") console.log("Hinweis: Stripe laeuft im Testmodus - es werden keine echten Zahlungen angenommen.");

    /*
     * Produktivbetrieb ohne APP_SECRET: Shop und Worker brechen beim Start mit derselben Meldung ab. Hier
     * zusaetzlich mit Exit 1 enden, damit in Docker Compose der Dienst "migrate" scheitert und app/worker
     * (depends_on: service_completed_successfully) gar nicht erst ohne Geheimnis anlaufen.
     */
    const appSecretItem = status.items.find((item) => item.key === "app_secret");
    if (process.env.NODE_ENV === "production" && appSecretItem && !appSecretItem.done) {
      throw new Error(MISSING_APP_SECRET_MESSAGE);
    }
  } finally {
    await closeDb();
  }
}

if (!hasServerCondition()) rerunWithServerCondition();

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Unbekannter Fehler bei der Einrichtung.");
  process.exit(1);
});
