import "server-only";
import { and, count, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { marketingConsents } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { DomainError, type MarketingModule } from "@/server/contracts";
import { hashToken, randomToken } from "@/server/auth";
import { getSettings } from "@/server/settings";
import { sendMarketingMail, type MarketingSendResult } from "./mailer";
import { fill, MAIL_TEXTS } from "./texts";
import { isSignedUnsubscribeToken, verifyUnsubscribeToken } from "./tokens";
import { confirmUrl } from "./urls";

/**
 * Werbeeinwilligungen (DSGVO Art. 7, Art. 130 Codice Privacy): Double-Opt-in, Nachweis (Zeitpunkt, Quelle,
 * Textversion, Sprache), Widerruf jederzeit. Gueltig ist eine Einwilligung nur bestaetigt und nicht widerrufen.
 */

/** Tage, die ein Bestaetigungslink gueltig ist. */
export const CONFIRMATION_VALID_DAYS = 30;
/** Version des Einwilligungstextes der Newsletter-Seite (Nachweis); bei Textaenderung erhoehen. */
export const NEWSLETTER_CONSENT_VERSION = "newsletter-2026-12";

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const recordSchema = z.object({
  email: emailSchema,
  userId: z.uuid().nullish(),
  source: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9][a-z0-9_.-]*$/),
  locale: z.enum(SUPPORTED_LOCALES),
  consentVersion: z.string().trim().max(100).nullish(),
});
const tokenSchema = z.string().trim().min(16).max(300);

export type RecordConsentInput = Parameters<MarketingModule["recordConsent"]>[0];
export type RecordConsentOptions = {
  /** Bestaetigungsmail senden (Standard true). Ohne Mail bleibt die Einwilligung unbestaetigt und damit ungueltig. */
  sendConfirmation?: boolean;
};
export type RecordConsentResult = Awaited<ReturnType<MarketingModule["recordConsent"]>> & {
  /** Ergebnis der Bestaetigungsmail; "failed" = Einwilligung gespeichert, Mail nicht zugestellt. */
  confirmation: MarketingSendResult | "skipped" | "failed";
};

function log(level: "info" | "error", msg: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}

async function sendConfirmationMail(consentId: string, email: string, locale: Locale, token: string): Promise<MarketingSendResult> {
  const settings = await getSettings();
  const t = MAIL_TEXTS[locale];
  const shop = settings.shop.name;
  return sendMarketingMail(
    {
      to: email,
      locale,
      template: "marketing_confirm",
      subject: fill(t.confirm.subject, { shop }),
      heading: t.confirm.heading,
      paragraphs: [fill(t.confirm.intro, { shop })],
      button: { label: t.confirm.button, url: confirmUrl(locale, token) },
      notes: [fill(t.confirm.validity, { days: CONFIRMATION_VALID_DAYS }), t.confirm.ignore],
      entity: "marketing_consent",
      entityId: consentId,
    },
    settings,
  );
}

/**
 * Speichert eine Einwilligung (unbestaetigt) mit Nachweis und verschickt die Bestaetigungsmail (Double-Opt-in).
 * Jede Anmeldung ist ein eigener Datensatz; eine bestehende gueltige Einwilligung bleibt unberuehrt.
 * Wirft nur bei ungueltigen Eingaben (ZodError); ein Mailfehler wird im Ergebnis gemeldet.
 */
export async function recordConsent(input: RecordConsentInput, opts: RecordConsentOptions = {}): Promise<RecordConsentResult> {
  const data = recordSchema.parse(input);
  const token = randomToken(32);
  const db = await getDb();
  const [row] = await db
    .insert(marketingConsents)
    .values({
      email: data.email,
      userId: data.userId ?? null,
      source: data.source,
      consentVersion: data.consentVersion ?? null,
      locale: data.locale,
      tokenHash: hashToken(token),
    })
    .returning({ id: marketingConsents.id });
  if (!row) throw new DomainError("internal", "Einwilligung konnte nicht gespeichert werden.");

  let confirmation: RecordConsentResult["confirmation"] = "skipped";
  if (opts.sendConfirmation !== false) {
    try {
      confirmation = await sendConfirmationMail(row.id, data.email, data.locale, token);
    } catch (err) {
      confirmation = "failed";
      log("error", "marketing_confirmation_failed", { consentId: row.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { consentId: row.id, token, confirmation };
}

export type ConfirmConsentResult = { consentId: string; locale: Locale; alreadyConfirmed: boolean };

/** Bestaetigt eine Einwilligung ueber das Double-Opt-in-Token. DomainError("consent_not_found") bei ungueltigem/abgelaufenem Token. */
export async function confirmConsent(token: string, now: Date = new Date()): Promise<ConfirmConsentResult> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success || isSignedUnsubscribeToken(parsed.data)) throw new DomainError("consent_not_found", "Ungueltiges Bestaetigungstoken.");
  const db = await getDb();
  const [row] = await db.select().from(marketingConsents).where(eq(marketingConsents.tokenHash, hashToken(parsed.data))).limit(1);
  if (!row || row.withdrawnAt) throw new DomainError("consent_not_found", "Einwilligung nicht gefunden oder widerrufen.");
  const locale = (SUPPORTED_LOCALES as readonly string[]).includes(row.locale) ? (row.locale as Locale) : "it";
  if (row.confirmedAt) return { consentId: row.id, locale, alreadyConfirmed: true };
  const expiresAt = row.consentedAt.getTime() + CONFIRMATION_VALID_DAYS * 24 * 60 * 60 * 1000;
  if (now.getTime() > expiresAt) throw new DomainError("consent_not_found", "Bestaetigungslink abgelaufen.");
  await db.update(marketingConsents).set({ confirmedAt: now }).where(and(eq(marketingConsents.id, row.id), isNull(marketingConsents.confirmedAt)));
  return { consentId: row.id, locale, alreadyConfirmed: false };
}

/** Sucht die Einwilligung zu einem Token (Double-Opt-in oder signiertes Abmeldetoken). */
async function findByToken(token: string) {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) return null;
  const db = await getDb();
  if (isSignedUnsubscribeToken(parsed.data)) {
    const id = verifyUnsubscribeToken(parsed.data);
    if (!id) return null;
    const [row] = await db.select().from(marketingConsents).where(eq(marketingConsents.id, id)).limit(1);
    return row ?? null;
  }
  const [row] = await db.select().from(marketingConsents).where(eq(marketingConsents.tokenHash, hashToken(parsed.data))).limit(1);
  return row ?? null;
}

/** Sprache der Einwilligung zu einem Token (Abmeldeseite); null = unbekanntes Token. */
export async function consentLocaleForToken(token: string): Promise<Locale | null> {
  const row = await findByToken(token);
  if (!row) return null;
  return (SUPPORTED_LOCALES as readonly string[]).includes(row.locale) ? (row.locale as Locale) : "it";
}

/**
 * Widerruf: alle noch nicht widerrufenen Einwilligungen derselben Adresse (wer sich abmeldet, will keine
 * Werbung mehr – egal ueber welche Anmeldung). Token: Double-Opt-in- oder signiertes Abmeldetoken.
 * DomainError("consent_not_found") bei unbekanntem Token; bei unbekannter Adresse { withdrawn: 0 }.
 */
export const withdrawConsent: MarketingModule["withdrawConsent"] = async (ref) => {
  let email: string;
  if ("token" in ref) {
    const row = await findByToken(ref.token);
    if (!row) throw new DomainError("consent_not_found", "Abmeldetoken unbekannt.");
    email = row.email.toLowerCase();
  } else {
    email = emailSchema.parse(ref.email);
  }
  const db = await getDb();
  const rows = await db
    .update(marketingConsents)
    .set({ withdrawnAt: new Date() })
    .where(and(sql`lower(${marketingConsents.email}) = ${email}`, isNull(marketingConsents.withdrawnAt)))
    .returning({ id: marketingConsents.id });
  return { withdrawn: rows.length };
};

export type ValidConsent = { id: string; email: string; locale: Locale; confirmedAt: Date };

/** Neueste gueltige (bestaetigte, nicht widerrufene) Einwilligung einer Adresse oder null. */
export async function findValidConsent(email: string): Promise<ValidConsent | null> {
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return null;
  const db = await getDb();
  const [row] = await db
    .select({ id: marketingConsents.id, email: marketingConsents.email, locale: marketingConsents.locale, confirmedAt: marketingConsents.confirmedAt })
    .from(marketingConsents)
    .where(and(sql`lower(${marketingConsents.email}) = ${parsed.data}`, isNotNull(marketingConsents.confirmedAt), isNull(marketingConsents.withdrawnAt)))
    .orderBy(desc(marketingConsents.confirmedAt))
    .limit(1);
  if (!row || !row.confirmedAt) return null;
  const locale = (SUPPORTED_LOCALES as readonly string[]).includes(row.locale) ? (row.locale as Locale) : "it";
  return { id: row.id, email: row.email, locale, confirmedAt: row.confirmedAt };
}

export type ConsentStats = {
  /** Adressen mit gueltiger Einwilligung. */
  activeEmails: number;
  /** Anmeldungen, deren Bestaetigung noch aussteht (Link noch gueltig, Adresse ohne gueltige Einwilligung). */
  pendingEmails: number;
  /** Widerrufe in den letzten 30 Tagen (Datensaetze). */
  withdrawnLast30Days: number;
  /** Gueltige Einwilligungen je Quelle (Adressen). */
  bySource: { source: string; emails: number }[];
};

/** Kennzahlen ohne personenbezogene Daten (Verwaltung). */
export async function getConsentStats(now: Date = new Date()): Promise<ConsentStats> {
  const db = await getDb();
  const valid = and(isNotNull(marketingConsents.confirmedAt), isNull(marketingConsents.withdrawnAt));
  const [active] = await db.select({ n: sql<number>`count(distinct lower(${marketingConsents.email}))::int` }).from(marketingConsents).where(valid);
  const cutoff = new Date(now.getTime() - CONFIRMATION_VALID_DAYS * 24 * 60 * 60 * 1000);
  const [pending] = await db
    .select({ n: sql<number>`count(distinct lower(${marketingConsents.email}))::int` })
    .from(marketingConsents)
    .where(
      and(
        isNull(marketingConsents.confirmedAt),
        isNull(marketingConsents.withdrawnAt),
        gte(marketingConsents.consentedAt, cutoff),
        sql`not exists (select 1 from marketing_consents v where lower(v.email) = lower(${marketingConsents.email}) and v.confirmed_at is not null and v.withdrawn_at is null)`,
      ),
    );
  const [withdrawn] = await db
    .select({ n: count() })
    .from(marketingConsents)
    .where(gte(marketingConsents.withdrawnAt, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)));
  const bySource = await db
    .select({ source: marketingConsents.source, emails: sql<number>`count(distinct lower(${marketingConsents.email}))::int` })
    .from(marketingConsents)
    .where(valid)
    .groupBy(marketingConsents.source)
    .orderBy(marketingConsents.source);
  return {
    activeEmails: Number(active?.n ?? 0),
    pendingEmails: Number(pending?.n ?? 0),
    withdrawnLast30Days: Number(withdrawn?.n ?? 0),
    bySource: bySource.map((row) => ({ source: row.source, emails: Number(row.emails) })),
  };
}
