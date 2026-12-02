/** Anzeigeformate der Verwaltung (deutsch, Zeitzone des Firmensitzes). */
const TIME_ZONE = "Europe/Rome";

const dateTimeFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE });
const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: TIME_ZONE });
const numberFormat = new Intl.NumberFormat("de-DE");

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "–";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "–" : dateTimeFormat.format(date);
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "–";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "–" : dateFormat.format(date);
}

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** Dauer zwischen zwei Zeitpunkten als "12 s", "3 min 05 s" oder "1 h 12 min". */
export function formatDuration(from: Date | null | undefined, to: Date | null | undefined): string {
  if (!from || !to) return "–";
  const seconds = Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, "0")} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** Abstand zu jetzt in Worten, z. B. "vor 7 Minuten". */
export function formatAge(value: Date | null | undefined, now: Date = new Date()): string {
  if (!value) return "–";
  const minutes = Math.max(0, Math.round((now.getTime() - value.getTime()) / 60_000));
  if (minutes < 1) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} ${minutes === 1 ? "Minute" : "Minuten"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `vor ${hours} ${hours === 1 ? "Stunde" : "Stunden"}`;
  return `vor ${Math.floor(hours / 24)} Tagen`;
}

/** Sync-Intervall in Minuten als lesbarer Text. */
export function formatInterval(minutes: number): string {
  if (minutes <= 0) return "aus";
  if (minutes % 1440 === 0) return minutes === 1440 ? "täglich" : `alle ${minutes / 1440} Tage`;
  if (minutes % 60 === 0) return minutes === 60 ? "stündlich" : `alle ${minutes / 60} Stunden`;
  return `alle ${minutes} Minuten`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Byte`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

/** Lange technische Texte (Fehlermeldungen) fuer Tabellen kuerzen. */
export function truncate(text: string, max = 160): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
