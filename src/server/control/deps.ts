import "server-only";
import type { NotifyModule, OpsModule, PricingModule, TaxCenterModule } from "@/server/contracts";

/**
 * Zugriff auf Fachmodule anderer Bereiche ausschliesslich ueber ihre Vertraege (src/server/contracts.ts).
 *
 * Die Module entstehen parallel und werden erst bei Bedarf geladen (dynamischer Import, kein Importzyklus).
 * Ist ein Modul nicht vorhanden oder erfuellt es den Vertrag nicht, liefert der Lader null - der Aufrufer
 * behandelt das als "unbekannt" bzw. "nicht verbunden", nie als erfundenen Wert.
 */

type Overrides = {
  pricing?: Pick<PricingModule, "computeCost"> | null;
  notify?: NotifyModule | null;
  taxCenter?: Pick<TaxCenterModule, "estimateTaxReserve" | "estimateInps"> | null;
  ops?: Pick<OpsModule, "systemStatus"> | null;
};

const g = globalThis as unknown as { __nexoraControlDeps?: Overrides };

function override<K extends keyof Overrides>(key: K): Overrides[K] | undefined {
  const o = g.__nexoraControlDeps;
  return o && key in o ? o[key] : undefined;
}

function hasFunctions(mod: unknown, names: string[]): boolean {
  return typeof mod === "object" && mod !== null && names.every((n) => typeof (mod as Record<string, unknown>)[n] === "function");
}

export async function loadPricing(): Promise<Pick<PricingModule, "computeCost"> | null> {
  const o = override("pricing");
  if (o !== undefined) return o;
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore -- Modul des Bereichs Profit Engine; entsteht parallel
    const mod: unknown = await import("@/server/pricing");
    return hasFunctions(mod, ["computeCost"]) ? (mod as Pick<PricingModule, "computeCost">) : null;
  } catch {
    return null;
  }
}

export async function loadNotify(): Promise<NotifyModule | null> {
  const o = override("notify");
  if (o !== undefined) return o;
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore -- Modul des Bereichs Benachrichtigungen; entsteht parallel
    const mod: unknown = await import("@/server/notify");
    return hasFunctions(mod, ["notifyAdmin"]) ? (mod as NotifyModule) : null;
  } catch {
    return null;
  }
}

export async function loadTaxCenter(): Promise<Pick<TaxCenterModule, "estimateTaxReserve" | "estimateInps"> | null> {
  const o = override("taxCenter");
  if (o !== undefined) return o;
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore -- Modul des Bereichs Steuern; entsteht parallel
    const mod: unknown = await import("@/server/tax-center");
    return hasFunctions(mod, ["estimateTaxReserve", "estimateInps"]) ? (mod as Pick<TaxCenterModule, "estimateTaxReserve" | "estimateInps">) : null;
  } catch {
    return null;
  }
}

export async function loadOps(): Promise<Pick<OpsModule, "systemStatus"> | null> {
  const o = override("ops");
  if (o !== undefined) return o;
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore -- Modul des Bereichs Betrieb; entsteht parallel
    const mod: unknown = await import("@/server/ops");
    return hasFunctions(mod, ["systemStatus"]) ? (mod as Pick<OpsModule, "systemStatus">) : null;
  } catch {
    return null;
  }
}

/**
 * Meldung an den Betreiber ueber NotifyModule. Wirft nie: ein fehlendes Modul oder ein Fehler beim Versand
 * darf eine Sperrentscheidung nicht rueckgaengig machen.
 */
export async function notifyAdminSafely(kind: string, data: Record<string, unknown>): Promise<"sent" | "unavailable" | "failed"> {
  try {
    const notify = await loadNotify();
    if (!notify) return "unavailable";
    await notify.notifyAdmin(kind, data);
    return "sent";
  } catch (error) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: "control_notify_failed", kind, error: error instanceof Error ? error.message : String(error) }));
    return "failed";
  }
}

/** Nur fuer Tests: Module ersetzen (undefined-Schluessel = echtes Modul laden, null = "nicht vorhanden"). */
export function setControlDependenciesForTesting(overrides: Overrides | null): void {
  g.__nexoraControlDeps = overrides ?? undefined;
}
