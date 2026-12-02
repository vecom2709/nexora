import { ADMIN_ROUTES } from "@/lib/ui/routes";
import type { OperationsItem } from "./home-panels";

/** Eine Sicherung gilt als veraltet, wenn die letzte erfolgreiche aelter als zwei Tage ist (wie im Systemstatus). */
export const BACKUP_STALE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** Ausschnitt aus OperationsOverview (@/server/ops), den die Startseite zeigt. */
export type OperationsSnapshot = {
  unresolvedErrors: number;
  lastSuccessfulBackupAt: Date | null;
  processing: { lastBeatAt: Date | null; source: "worker" | "scheduler" | null; fresh: boolean };
  jobsDue: number;
};

export type OperationsTexts = {
  /** Uebersetzer des Admin-Namensraums "ops". */
  ops: (key: string, values?: Record<string, string | number>) => string;
  formatDate: (value: Date) => string;
  formatInt: (value: number) => string;
};

/**
 * Kennzahlen fuer die Startseite. Nur echte Werte aus dieser Installation: fehlt ein Herzschlag oder eine Sicherung,
 * steht das als Text da (nie als erfundener Zeitpunkt).
 */
export function operationsItems(s: OperationsSnapshot, texts: OperationsTexts, now: Date, opts: { mayBackups: boolean }): OperationsItem[] {
  const { ops, formatDate, formatInt } = texts;
  const backupAt = s.lastSuccessfulBackupAt;
  const backupStale = backupAt === null || now.getTime() - backupAt.getTime() > BACKUP_STALE_AFTER_MS;
  const beat = s.processing.lastBeatAt;
  return [
    {
      label: ops("system.openErrors"),
      value: formatInt(s.unresolvedErrors),
      health: s.unresolvedErrors > 0 ? "warning" : "ok",
      href: ADMIN_ROUTES.errors,
    },
    {
      label: ops("system.lastSuccessfulBackup"),
      value: backupAt ? formatDate(backupAt) : ops("system.noBackup"),
      health: backupStale ? "danger" : "ok",
      healthLabel: backupStale ? ops("system.backupStale") : undefined,
      href: opts.mayBackups ? ADMIN_ROUTES.backups : undefined,
    },
    {
      label: ops("system.processing"),
      value: beat
        ? ops("system.heartbeatValue", { time: formatDate(beat), source: s.processing.source ? ops(`system.source.${s.processing.source}`) : "–" })
        : ops("system.neverSeen"),
      health: s.processing.fresh ? "ok" : "danger",
      healthLabel: s.processing.fresh ? ops("system.processingActive") : ops("system.processingStale"),
    },
    {
      label: ops("system.jobsDue"),
      value: formatInt(s.jobsDue),
      health: "neutral",
    },
  ];
}
