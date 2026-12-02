import "server-only";

/**
 * Fachmodule, die beim Laden Job-Handler bzw. wiederkehrende Aufgaben registrieren (./registry.ts).
 * Worker und Cron laden sie vor der Verarbeitung (loadJobExtensions).
 *
 * JEDER BEREICH ENTKOMMENTIERT NUR SEINE EIGENE ZEILE, sobald sein Modul (index.ts) existiert und
 * registerJobHandler(...) aufruft. Keine weiteren Aenderungen an dieser Datei.
 * Solange eine Zeile auskommentiert ist, schlagen die Jobs des Moduls mit "job_handler_missing" fehl.
 */
const EXTENSION_MODULES: Record<string, () => Promise<unknown>> = {
  pricing: () => import("@/server/pricing"),
  finder: () => import("@/server/finder"),
  compliance: () => import("@/server/compliance"),
  publisher: () => import("@/server/publisher"),
  "stripe-account": () => import("@/server/stripe-account"),
  // cashflow: () => import("@/server/cashflow"),
  // bank: () => import("@/server/bank"),
  // "tax-center": () => import("@/server/tax-center"),
  marketing: () => import("@/server/marketing"),
  notify: () => import("@/server/notify"),
  ops: () => import("@/server/ops"),
  control: () => import("@/server/control"),
  service: () => import("@/server/service"),
  // reviews: () => import("@/server/reviews"),
};

export type ExtensionLoadResult = { loaded: string[]; failed: { module: string; error: string }[] };

let loading: Promise<ExtensionLoadResult> | null = null;

/** Laedt alle eingetragenen Module einmal je Prozess. Ein fehlerhaftes Modul blockiert die uebrigen nicht. */
export function loadJobExtensions(): Promise<ExtensionLoadResult> {
  loading ??= (async () => {
    const result: ExtensionLoadResult = { loaded: [], failed: [] };
    for (const [name, load] of Object.entries(EXTENSION_MODULES)) {
      try {
        await load();
        result.loaded.push(name);
      } catch (err) {
        const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        result.failed.push({ module: name, error: error.slice(0, 500) });
        console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "job_extension_load_failed", module: name, error }));
      }
    }
    // Fehlgeschlagene Module beim naechsten Aufruf erneut versuchen.
    if (result.failed.length > 0) loading = null;
    return result;
  })();
  return loading;
}

/** Eingetragene (entkommentierte) Module, z. B. fuer den Systemstatus. */
export function listJobExtensionModules(): string[] {
  return Object.keys(EXTENSION_MODULES);
}
