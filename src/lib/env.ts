import { z } from "zod";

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
