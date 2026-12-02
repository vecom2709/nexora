import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { authTokens, users } from "@/db/schema";
import { env } from "@/lib/env";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { DomainError, type EmailMessage } from "@/server/contracts";
import { syncMarketingConsent } from "./account";
import { writeAudit } from "./audit";
import { hashToken, randomToken } from "./crypto";
import { assertPasswordPolicy, hashPassword } from "./password";
import { rateLimit } from "./rate-limit";
import { UNKNOWN_IP } from "./request";
import { deleteUserSessions } from "./sessions";
import { emailEquals, emailSchema, isDeactivated, parseInput, userLocale, uuidSchema, type UserRow } from "./shared";

export const PASSWORD_RESET_TTL_MINUTES = 60;
export const EMAIL_VERIFY_TTL_HOURS = 24;

type TokenPurpose = "password_reset" | "email_verify";

const localeSchema = z.enum(SUPPORTED_LOCALES);
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{20,200}$/);

function clientKey(ip: string | null | undefined): string {
  return ip && ip !== UNKNOWN_IP ? ip : UNKNOWN_IP;
}

/** Reiht eine Mail ueber die Job-Warteschlange ein; innerhalb der Transaktion (Outbox-Muster). */
async function enqueueEmail(tx: DbOrTx, message: EmailMessage): Promise<void> {
  const { enqueueJob } = await import("@/server/jobs");
  await enqueueJob("email.send", message, { tx });
}

function accountUrl(locale: Locale, page: "reset" | "verify", token: string): string {
  const base = env().APP_URL.replace(/\/+$/, "");
  return `${base}/${locale}/account/${page}?token=${encodeURIComponent(token)}`;
}

/** Erzeugt ein Einmal-Token; gespeichert wird nur der SHA-256-Hash. Aeltere offene Tokens desselben Zwecks verfallen. */
async function createAuthToken(tx: DbOrTx, userId: string, purpose: TokenPurpose, ttlMs: number): Promise<string> {
  await tx.delete(authTokens).where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt)));
  const token = randomToken(32);
  await tx.insert(authTokens).values({ purpose, tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + ttlMs) });
  return token;
}

/** Loest ein Token atomar ein (genau einmal). Liefert die Benutzer-ID oder null. */
async function consumeAuthToken(tx: DbOrTx, token: string, purpose: TokenPurpose): Promise<string | null> {
  const now = new Date();
  const rows = await tx
    .update(authTokens)
    .set({ usedAt: now })
    .where(
      and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt), gt(authTokens.expiresAt, now)),
    )
    .returning({ userId: authTokens.userId });
  return rows[0]?.userId ?? null;
}

async function sendVerificationMail(tx: DbOrTx, user: Pick<UserRow, "id" | "email" | "locale">): Promise<void> {
  const token = await createAuthToken(tx, user.id, "email_verify", EMAIL_VERIFY_TTL_HOURS * 3_600_000);
  const locale = userLocale(user);
  await enqueueEmail(tx, {
    to: user.email,
    template: "email_verify",
    locale,
    data: { url: accountUrl(locale, "verify", token) },
    entity: "user",
    entityId: user.id,
  });
}

async function sendResetMail(tx: DbOrTx, user: Pick<UserRow, "id" | "email" | "locale">): Promise<void> {
  const token = await createAuthToken(tx, user.id, "password_reset", PASSWORD_RESET_TTL_MINUTES * 60_000);
  const locale = userLocale(user);
  await enqueueEmail(tx, {
    to: user.email,
    template: "password_reset",
    locale,
    data: { url: accountUrl(locale, "reset", token), expiresInMinutes: PASSWORD_RESET_TTL_MINUTES },
    entity: "user",
    entityId: user.id,
  });
}

/** true, solange das Konto-Limit nicht erreicht ist; ueberschrittene Limits bleiben nach aussen unsichtbar. */
async function withinAccountLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  try {
    await rateLimit(key, limit, windowSeconds);
    return true;
  } catch (err) {
    if (err instanceof DomainError && err.code === "rate_limited") return false;
    throw err;
  }
}

const registerSchema = z.object({
  email: emailSchema,
  password: z.string().max(1000),
  name: z.string().trim().min(1).max(120).nullish(),
  locale: localeSchema.default(DEFAULT_LOCALE),
  marketingConsent: z.boolean().default(false),
});

export type RegisterInput = z.input<typeof registerSchema>;

/**
 * Registriert ein Kundenkonto und verschickt die Bestaetigungsmail. Es wird keine Sitzung angelegt.
 * Die Antwort verraet nicht, ob die Adresse bereits registriert ist: in dem Fall erhaelt die Inhaberin
 * stattdessen eine Mail zum Zuruecksetzen des Passworts.
 */
export async function register(input: RegisterInput, meta: { ip?: string | null } = {}): Promise<{ status: "verification_sent" }> {
  await rateLimit(`register:ip:${clientKey(meta.ip)}`, clientKey(meta.ip) === UNKNOWN_IP ? 200 : 10, 3600);
  const data = parseInput(registerSchema, input);
  assertPasswordPolicy(data.password, { email: data.email, role: "customer" });
  // Immer hashen, damit die Antwortzeit nicht verraet, ob das Konto existiert.
  const passwordHash = await hashPassword(data.password);
  const db = await getDb();
  const now = new Date();

  const createdUser = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(users)
      .values({
        email: data.email,
        passwordHash,
        role: "customer",
        name: data.name ?? null,
        locale: data.locale,
        marketingConsentAt: data.marketingConsent ? now : null,
      })
      .onConflictDoNothing()
      .returning();
    const created = inserted[0];
    if (!created) return null;
    await sendVerificationMail(tx, created);
    await writeAudit(
      { action: "auth.register", entity: "user", entityId: created.id, actorId: created.id, actorEmail: created.email, ip: meta.ip },
      tx,
    );
    return created;
  });
  if (createdUser) {
    // Ausserhalb der Transaktion: das Marketing-Modul verschickt die Bestaetigungsmail (Double-Opt-in) sofort.
    // Ohne Haken wird nichts widerrufen - eine eigene, bestaetigte Newsletter-Anmeldung bleibt bestehen.
    if (data.marketingConsent) {
      await syncMarketingConsent({ granted: true, email: createdUser.email, userId: createdUser.id, locale: data.locale, source: "registration" });
    }
    return { status: "verification_sent" };
  }

  // Adresse bereits vergeben: nach aussen dieselbe Antwort, die Inhaberin bekommt einen Reset-Link.
  const existing = (await db.select().from(users).where(emailEquals(data.email)).limit(1))[0];
  if (!existing || existing.deletedAt !== null || isDeactivated(existing)) return { status: "verification_sent" };
  if (!(await withinAccountLimit(`reset:account:${hashToken(data.email)}`, 3, 3600))) return { status: "verification_sent" };
  await db.transaction(async (tx) => {
    await sendResetMail(tx, existing);
    await writeAudit({ action: "auth.register_existing_email", entity: "user", entityId: existing.id, ip: meta.ip }, tx);
  });
  return { status: "verification_sent" };
}

/** Verschickt die Bestaetigungsmail erneut (hoechstens 3 pro Stunde; darueber wird still nichts gesendet). */
export async function requestEmailVerification(userId: string): Promise<void> {
  const id = parseInput(uuidSchema, userId);
  const db = await getDb();
  const user = (await db.select().from(users).where(eq(users.id, id)).limit(1))[0];
  if (!user || user.deletedAt !== null) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
  if (user.emailVerifiedAt !== null) return;
  if (!(await withinAccountLimit(`verify:account:${user.id}`, 3, 3600))) return;
  await db.transaction(async (tx) => sendVerificationMail(tx, user));
}

/** Bestaetigt die E-Mail-Adresse. Wirft DomainError("invalid_token") bei unbekanntem, abgelaufenem oder verbrauchtem Token. */
export async function verifyEmail(token: string): Promise<{ userId: string }> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) throw new DomainError("invalid_token", "Der Link ist ungueltig oder abgelaufen.");
  const db = await getDb();
  return db.transaction(async (tx) => {
    const userId = await consumeAuthToken(tx, parsed.data, "email_verify");
    if (!userId) throw new DomainError("invalid_token", "Der Link ist ungueltig oder abgelaufen.");
    const now = new Date();
    const updated = await tx
      .update(users)
      .set({ emailVerifiedAt: now, updatedAt: now })
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .returning({ id: users.id, email: users.email });
    const user = updated[0];
    if (!user) throw new DomainError("invalid_token", "Der Link ist ungueltig oder abgelaufen.");
    await writeAudit({ action: "auth.email_verified", entity: "user", entityId: user.id, actorId: user.id, actorEmail: user.email }, tx);
    return { userId: user.id };
  });
}

/**
 * Fordert einen Link zum Zuruecksetzen an (60 Minuten gueltig, einmalig).
 * Die Antwort ist fuer bekannte und unbekannte Adressen identisch; nur das IP-Limit ist sichtbar.
 */
export async function requestPasswordReset(email: string, meta: { ip?: string | null } = {}): Promise<{ status: "sent_if_exists" }> {
  await rateLimit(`reset:ip:${clientKey(meta.ip)}`, clientKey(meta.ip) === UNKNOWN_IP ? 200 : 10, 900);
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return { status: "sent_if_exists" };
  const allowed = await withinAccountLimit(`reset:account:${hashToken(parsed.data)}`, 3, 3600);
  const db = await getDb();
  const user = (await db.select().from(users).where(and(emailEquals(parsed.data), isNull(users.deletedAt))).limit(1))[0];
  if (!allowed || !user || isDeactivated(user)) return { status: "sent_if_exists" };
  await db.transaction(async (tx) => {
    await sendResetMail(tx, user);
    await writeAudit({ action: "auth.password_reset_requested", entity: "user", entityId: user.id, ip: meta.ip }, tx);
  });
  return { status: "sent_if_exists" };
}

/**
 * Setzt das Passwort mit einem gueltigen Token neu. Beendet alle Sitzungen, hebt eine Anmeldesperre auf
 * und gilt als Nachweis der E-Mail-Adresse. Wirft DomainError("invalid_token") bzw. DomainError("weak_password").
 */
export async function resetPassword(token: string, newPassword: string, meta: { ip?: string | null } = {}): Promise<void> {
  await rateLimit(`reset-confirm:ip:${clientKey(meta.ip)}`, clientKey(meta.ip) === UNKNOWN_IP ? 300 : 20, 900);
  const invalid = () => new DomainError("invalid_token", "Der Link ist ungueltig oder abgelaufen.");
  const parsedToken = tokenSchema.safeParse(token);
  if (!parsedToken.success || typeof newPassword !== "string") throw invalid();
  const db = await getDb();

  // Erst pruefen (ohne das Token zu verbrauchen), damit ein zu schwaches Passwort den Link nicht entwertet.
  const now = new Date();
  const candidate = (
    await db
      .select({ user: users })
      .from(authTokens)
      .innerJoin(users, eq(users.id, authTokens.userId))
      .where(
        and(
          eq(authTokens.tokenHash, hashToken(parsedToken.data)),
          eq(authTokens.purpose, "password_reset"),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, now),
        ),
      )
      .limit(1)
  )[0]?.user;
  if (!candidate || candidate.deletedAt !== null || isDeactivated(candidate)) throw invalid();
  assertPasswordPolicy(newPassword, { email: candidate.email, role: candidate.role });
  const passwordHash = await hashPassword(newPassword);

  await db.transaction(async (tx) => {
    const userId = await consumeAuthToken(tx, parsedToken.data, "password_reset");
    if (!userId || userId !== candidate.id) throw invalid();
    const at = new Date();
    await tx
      .update(users)
      .set({
        passwordHash,
        failedLogins: 0,
        lockedUntil: null,
        emailVerifiedAt: candidate.emailVerifiedAt ?? at,
        updatedAt: at,
      })
      .where(eq(users.id, userId));
    await deleteUserSessions(userId, { tx });
    await writeAudit(
      { action: "auth.password_reset", entity: "user", entityId: userId, actorId: userId, actorEmail: candidate.email, ip: meta.ip },
      tx,
    );
  });
}
