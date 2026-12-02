import { z } from "zod";

/**
 * Optionale ganze Zahl aus der Umgebung: leer, fehlend oder ungueltig = Standardwert (bricht den Start nie ab).
 * Gleiche Regel wie intFromEnv in src/server/ops/backup.ts (nur Ziffern, hoechstens 6 Stellen).
 */
function optionalCount(fallback: number) {
  return z
    .string()
    .optional()
    .transform((value) => (typeof value === "string" && /^\d{1,6}$/.test(value.trim()) ? Number.parseInt(value.trim(), 10) : fallback));
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().optional().default(""),
  APP_SECRET: z.string().optional().default(""),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  STRIPE_LIVE_MODE_CONFIRMED: z.string().optional().default("false"),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASSWORD: z.string().optional().default(""),
  SMTP_FROM: z.string().optional().default(""),
  CRON_SECRET: z.string().optional().default(""),
  /** "true", wenn die Anwendung hinter einem vertrauenswuerdigen Reverse-Proxy laeuft (x-forwarded-for, x-real-ip, x-forwarded-host werden dann ausgewertet). */
  TRUST_PROXY: z.string().optional().default("false"),
  /** Optional: Bot-Token fuer Telegram-Benachrichtigungen an den Betreiber (Modul notify). Leer = nicht verbunden. Nie in Logs ausgeben. */
  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  /** Optional: Zielordner der Datensicherungen (Modul ops, scripts/backup.sh). Leer = <Projekt>/backups. */
  BACKUP_DIR: z.string().optional().default(""),
  /** Optional: Sicherungen loeschen, die aelter als so viele Tage sind (0-999999, wie scripts/backup.sh). Ungueltig/leer = 14. */
  BACKUP_KEEP_DAYS: optionalCount(14),
  /** Optional: so viele Sicherungen bleiben unabhaengig vom Alter mindestens erhalten (0-999999). Ungueltig/leer = 7. */
  BACKUP_KEEP_MIN: optionalCount(7),
  /** Optional: Ordner der Dateiablage (in der Sicherung "files" enthalten). Leer = <Projekt>/storage. */
  NEXORA_FILES_DIR: z.string().optional().default(""),
  /** Optional: Commit des Builds (Build-Argument, Anzeige im Systemstatus). Leer = unbekannt. */
  NEXORA_COMMIT: z.string().optional().default(""),
});

export type Env = z.infer<typeof schema>;

/** Liest die Umgebung bei jedem Aufruf neu (Tests duerfen process.env aendern). */
export function env(): Env {
  return schema.parse(process.env);
}

/**
 * Liefert APP_SECRET. In Produktion ist ein Geheimnis mit mindestens 32 Zeichen Pflicht;
 * in Entwicklung/Test wird ein fester, unsicherer Entwicklungswert verwendet.
 */
export function appSecret(): string {
  const e = env();
  if (e.APP_SECRET.length >= 32) return e.APP_SECRET;
  if (e.NODE_ENV === "production") {
    throw new Error("APP_SECRET fehlt oder ist kuerzer als 32 Zeichen.");
  }
  return "dev-only-insecure-secret-do-not-use-in-production";
}
