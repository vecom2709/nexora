import "server-only";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db } from "@/db";
import { rateLimits, sessions, users } from "@/db/schema";
import { DomainError, type SessionUser } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { writeAudit, currentIpOrNull } from "./audit";
import { decryptSecret, encryptSecret, hashToken } from "./crypto";
import { dummyVerify, hashPassword, needsRehash, verifyPassword } from "./password";
import { rateLimit } from "./rate-limit";
import { UNKNOWN_IP } from "./request";
import { deleteUserSessions, destroyCurrentSession, getSessionContext, issueSession, type SessionContext } from "./sessions";
import { emailEquals, emailSchema, isDeactivated, toSessionUser, type UserRow } from "./shared";
import { buildOtpauthUri, generateTotpSecret, TOTP_PERIOD_SECONDS, verifyTotpCode } from "./totp";
import { isBackofficeRole } from "@/lib/permissions";

export const LOGIN_MAX_FAILURES = 8;
export const LOGIN_LOCK_MINUTES = 15;

const WINDOW_SECONDS = 15 * 60;
const LOGIN_LIMIT_PER_IP = 30;
/** Ohne erkennbare IP teilen sich alle Clients einen Zaehler; das Limit ist deshalb grosszuegiger. */
const LOGIN_LIMIT_UNKNOWN_IP = 300;
/** Je (Konto, IP): eine fremde Adresse kann den Zaehler des Kontoinhabers nicht aufbrauchen. */
const LOGIN_LIMIT_PER_ACCOUNT_AND_IP = 20;
/** Fehlversuche je (Konto, IP) liegen in rate_limits, gebuendelt je Minute. */
const FAILURE_BUCKET_MS = 60_000;
const TOTP_LIMIT = 5;
const TOTP_WINDOW_SECONDS = 5 * 60;

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(1000),
});

const metaSchema = z.object({
  ip: z.string().max(64).nullish(),
  userAgent: z.string().max(2000).nullish(),
});

function invalidCredentials(): DomainError {
  return new DomainError("invalid_credentials", "E-Mail-Adresse oder Passwort ist falsch.");
}

function failureKey(accountKey: string, ip: string): string {
  return `login-fail:${accountKey}:${ip}`;
}

/** Merkt einen Fehlversuch der Adresse gegen das Konto (Minutenfenster, atomar erhoeht). */
async function recordFailure(db: Db, accountKey: string, ip: string, nowMs: number): Promise<void> {
  const windowStart = new Date(Math.floor(nowMs / FAILURE_BUCKET_MS) * FAILURE_BUCKET_MS);
  await db
    .insert(rateLimits)
    .values({ key: failureKey(accountKey, ip), windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } });
}

/** true, wenn die Adresse innerhalb der Sperrdauer (plus Fensterbreite) gegen dieses Konto gescheitert ist. */
async function hasRecentFailure(db: Db, accountKey: string, ip: string, nowMs: number): Promise<boolean> {
  const since = new Date(nowMs - LOGIN_LOCK_MINUTES * 60_000 - FAILURE_BUCKET_MS);
  const rows = await db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .where(and(eq(rateLimits.key, failureKey(accountKey, ip)), gte(rateLimits.windowStart, since)))
    .limit(1);
  return rows.length > 0;
}

/**
 * Anmeldung mit E-Mail und Passwort.
 * - Rate-Limit je IP und je (Konto, IP) (DomainError("rate_limited")).
 * - Unbekannte E-Mail, falsches Passwort, gesperrtes und deaktiviertes Konto liefern denselben Fehler
 *   DomainError("invalid_credentials") bei vergleichbarer Antwortzeit (Dummy-Hash).
 * - Nach 8 Fehlversuchen ist das Konto 15 Minuten gesperrt. Die Sperre gilt fuer jede Adresse, die in dieser
 *   Zeit gegen das Konto gescheitert ist, und fuer jedes falsche Passwort. Das richtige Passwort von einer
 *   bisher unauffaelligen Adresse wird weiterhin angenommen, damit ein Angreifer den Kontoinhaber nicht gezielt
 *   aussperren kann (Lockout-DoS). Ohne erkennbare IP (TRUST_PROXY nicht gesetzt) gibt es keine unauffaellige
 *   Adresse: dann sperrt die Sperre wie bisher alle.
 * - Deaktivierte Konten (lockedUntil = DEACTIVATED_UNTIL) werden immer abgelehnt.
 * - Die bisherige Sitzung des Browsers wird verworfen, eine neue ausgestellt (Schutz vor Session-Fixation).
 * - Bei aktivem TOTP ist die Sitzung bis verifyTotp() unbestaetigt (mfaRequired = true).
 */
export async function login(
  email: string,
  password: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<{ user: SessionUser; mfaRequired: boolean }> {
  const { ip, userAgent } = metaSchema.catch({ ip: null, userAgent: null }).parse(meta);
  const clientIp = ip && ip !== UNKNOWN_IP ? ip : null;
  await rateLimit(`login:ip:${clientIp ?? UNKNOWN_IP}`, clientIp ? LOGIN_LIMIT_PER_IP : LOGIN_LIMIT_UNKNOWN_IP, WINDOW_SECONDS);

  const parsed = loginSchema.safeParse({ email, password });
  if (!parsed.success) {
    await dummyVerify(typeof password === "string" ? password.slice(0, 1000) : "");
    throw invalidCredentials();
  }
  const input = parsed.data;
  const accountKey = hashToken(input.email);
  await rateLimit(`login:account:${accountKey}:${clientIp ?? UNKNOWN_IP}`, LOGIN_LIMIT_PER_ACCOUNT_AND_IP, WINDOW_SECONDS);

  const db = await getDb();
  const found = await db.select().from(users).where(and(emailEquals(input.email), isNull(users.deletedAt))).limit(1);
  const user = found[0];
  const now = Date.now();

  if (!user || !user.passwordHash) {
    await dummyVerify(input.password);
    throw invalidCredentials();
  }

  const passwordOk = await verifyPassword(input.password, user.passwordHash);
  const locked = user.lockedUntil !== null && user.lockedUntil.getTime() > now;

  if (locked) {
    if (isDeactivated(user)) {
      await writeAudit({ action: "auth.login_rejected_deactivated", entity: "user", entityId: user.id, ip: clientIp });
      throw invalidCredentials();
    }
    // Waehrend der Sperre zaehlt kein Versuch gegen den Sperrzaehler. Abgelehnt werden falsche Passwoerter sowie
    // Adressen, die in der Sperrfrist selbst gescheitert sind (dazu zaehlt immer die unbekannte Adresse).
    const suspiciousIp = clientIp === null || (await hasRecentFailure(db, accountKey, clientIp, now));
    if (!passwordOk || suspiciousIp) {
      if (!passwordOk && clientIp) await recordFailure(db, accountKey, clientIp, now);
      await writeAudit({
        action: "auth.login_rejected_locked",
        entity: "user",
        entityId: user.id,
        data: { reason: passwordOk ? "ip_failed_during_lock" : "wrong_password" },
        ip: clientIp,
      });
      throw invalidCredentials();
    }
    // Richtiges Passwort von einer unauffaelligen Adresse: Anmeldung erlaubt, die Sperre bleibt fuer die anderen bestehen.
  }

  if (!passwordOk) {
    if (clientIp) await recordFailure(db, accountKey, clientIp, now);
    const updated = await db
      .update(users)
      .set({ failedLogins: sql`${users.failedLogins} + 1` })
      .where(eq(users.id, user.id))
      .returning({ failedLogins: users.failedLogins });
    const failures = updated[0]?.failedLogins ?? 0;
    if (failures >= LOGIN_MAX_FAILURES) {
      await db
        .update(users)
        .set({ failedLogins: 0, lockedUntil: new Date(now + LOGIN_LOCK_MINUTES * 60_000) })
        .where(eq(users.id, user.id));
      await writeAudit({
        action: "auth.account_locked",
        entity: "user",
        entityId: user.id,
        data: { failures, lockMinutes: LOGIN_LOCK_MINUTES },
        ip: clientIp,
      });
    } else {
      await writeAudit({ action: "auth.login_failed", entity: "user", entityId: user.id, data: { failures }, ip: clientIp });
    }
    throw invalidCredentials();
  }

  const patch: Partial<typeof users.$inferInsert> = {};
  if (user.failedLogins !== 0) patch.failedLogins = 0;
  // Eine abgelaufene Sperre wird aufgeraeumt; eine laufende bleibt fuer die auffaelligen Adressen bestehen.
  if (user.lockedUntil !== null && !locked) patch.lockedUntil = null;
  if (needsRehash(user.passwordHash)) patch.passwordHash = await hashPassword(input.password);
  if (Object.keys(patch).length > 0) {
    await db.update(users).set({ ...patch, updatedAt: new Date(now) }).where(eq(users.id, user.id));
  }

  await destroyCurrentSession();
  const mfaRequired = user.totpEnabledAt !== null;
  await issueSession(user, { ip: clientIp, userAgent }, { mfaVerified: false });
  await writeAudit({
    action: "auth.login",
    entity: "user",
    entityId: user.id,
    actorId: user.id,
    actorEmail: user.email,
    data: locked ? { mfaRequired, duringLock: true } : { mfaRequired },
    ip: clientIp,
  });
  return { user: toSessionUser(user, false), mfaRequired };
}

/** Beendet die aktuelle Sitzung und loescht das Cookie. */
export async function logout(): Promise<void> {
  const removed = await destroyCurrentSession();
  if (removed) {
    await writeAudit({ action: "auth.logout", entity: "user", entityId: removed.userId, actorId: removed.userId, ip: await currentIpOrNull() });
  }
}

/* ------------------------------------------------------------------ */
/* TOTP                                                                */
/* ------------------------------------------------------------------ */

/**
 * Replay-Schutz: jeder Zeitschritt ist je Benutzer nur einmal verwendbar, aeltere Schritte als der zuletzt
 * verwendete werden abgelehnt. Gespeichert wird atomar in rate_limits (Schluessel "totp-step:<userId>",
 * window_start = Beginn des Zeitschritts); der eindeutige Primaerschluessel verhindert doppelte Verwendung.
 */
async function consumeTotpStep(userId: string, step: number): Promise<boolean> {
  const db = await getDb();
  const key = `totp-step:${userId}`;
  const stepStart = new Date(step * TOTP_PERIOD_SECONDS * 1000);
  const newer = await db
    .select({ windowStart: rateLimits.windowStart })
    .from(rateLimits)
    .where(and(eq(rateLimits.key, key), gte(rateLimits.windowStart, stepStart)))
    .limit(1);
  if (newer.length > 0) return false;
  const inserted = await db
    .insert(rateLimits)
    .values({ key, windowStart: stepStart, count: 1 })
    .onConflictDoNothing()
    .returning({ key: rateLimits.key });
  return inserted.length > 0;
}

function invalidTotp(): DomainError {
  return new DomainError("invalid_totp", "Der Code ist ungueltig oder wurde bereits verwendet.");
}

async function checkTotp(user: UserRow, code: string): Promise<boolean> {
  if (!user.totpSecretEncrypted) return false;
  const secret = decryptSecret(user.totpSecretEncrypted);
  const step = verifyTotpCode(secret, typeof code === "string" ? code : "");
  if (step === null) return false;
  return consumeTotpStep(user.id, step);
}

async function requireSession(): Promise<SessionContext> {
  const ctx = await getSessionContext();
  if (!ctx) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
  return ctx;
}

/** Sitzung mit bestaetigtem zweiten Faktor (falls aktiviert). */
async function requireVerifiedSession(): Promise<SessionContext> {
  const ctx = await requireSession();
  if (ctx.user.totpEnabledAt !== null && !ctx.mfaVerified) {
    throw new DomainError("forbidden", "Zweiter Faktor fehlt in dieser Sitzung.", { reason: "mfa_required" });
  }
  return ctx;
}

/**
 * Bestaetigt den zweiten Faktor der laufenden Sitzung. Die Sitzung wird dabei erneuert (neues Token).
 * Wirft DomainError("invalid_totp") bzw. DomainError("rate_limited") nach 5 Versuchen in 5 Minuten.
 */
export async function verifyTotp(code: string): Promise<SessionUser> {
  const ctx = await requireSession();
  const { user } = ctx;
  if (user.totpEnabledAt === null) throw new DomainError("totp_not_enabled", "Zwei-Faktor-Anmeldung ist nicht aktiviert.");
  if (ctx.mfaVerified) return toSessionUser(user, true);
  await rateLimit(`totp:${user.id}`, TOTP_LIMIT, TOTP_WINDOW_SECONDS);
  const ip = await currentIpOrNull();
  if (!(await checkTotp(user, code))) {
    await writeAudit({ action: "auth.totp_failed", entity: "user", entityId: user.id, actorId: user.id, actorEmail: user.email, ip });
    throw invalidTotp();
  }
  const db = await getDb();
  const previous = await db.select({ ip: sessions.ip, userAgent: sessions.userAgent }).from(sessions).where(eq(sessions.id, ctx.sessionId)).limit(1);
  await destroyCurrentSession();
  await issueSession(user, { ip: previous[0]?.ip ?? ip, userAgent: previous[0]?.userAgent ?? null }, { mfaVerified: true });
  await writeAudit({ action: "auth.totp_verified", entity: "user", entityId: user.id, actorId: user.id, actorEmail: user.email, ip });
  return toSessionUser(user, true);
}

/**
 * Startet die Einrichtung (nur Backoffice-Rollen). Das Geheimnis wird verschluesselt gespeichert, aber erst mit
 * confirmTotpEnrollment() wirksam. Liefert Geheimnis und otpauth-URI zur einmaligen Anzeige (QR-Code).
 */
export async function beginTotpEnrollment(): Promise<{ secret: string; otpauthUri: string }> {
  const { user } = await requireVerifiedSession();
  if (!isBackofficeRole(user.role)) {
    throw new DomainError("forbidden", "Zwei-Faktor-Anmeldung ist nur fuer Verwaltungskonten vorgesehen.");
  }
  if (user.totpEnabledAt !== null) throw new DomainError("totp_already_enabled", "Zwei-Faktor-Anmeldung ist bereits aktiviert.");
  await rateLimit(`totp-enroll:${user.id}`, 10, 3600);
  const secret = generateTotpSecret();
  const db = await getDb();
  await db.update(users).set({ totpSecretEncrypted: encryptSecret(secret), updatedAt: new Date() }).where(eq(users.id, user.id));
  const settings = await getSettings();
  return { secret, otpauthUri: buildOtpauthUri({ secret, accountName: user.email, issuer: settings.shop.name }) };
}

/** Aktiviert TOTP nach Eingabe eines gueltigen Codes. Andere Sitzungen des Kontos werden beendet. */
export async function confirmTotpEnrollment(code: string): Promise<SessionUser> {
  const ctx = await requireVerifiedSession();
  const { user } = ctx;
  if (user.totpEnabledAt !== null) throw new DomainError("totp_already_enabled", "Zwei-Faktor-Anmeldung ist bereits aktiviert.");
  if (!user.totpSecretEncrypted) throw new DomainError("totp_not_pending", "Es wurde keine Einrichtung begonnen.");
  await rateLimit(`totp:${user.id}`, TOTP_LIMIT, TOTP_WINDOW_SECONDS);
  if (!(await checkTotp(user, code))) throw invalidTotp();
  const db = await getDb();
  const enabledAt = new Date();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpEnabledAt: enabledAt, updatedAt: enabledAt }).where(eq(users.id, user.id));
    await tx.update(sessions).set({ mfaVerified: true }).where(eq(sessions.id, ctx.sessionId));
    await deleteUserSessions(user.id, { exceptSessionId: ctx.sessionId, tx });
    await writeAudit(
      { action: "auth.totp_enabled", entity: "user", entityId: user.id, actorId: user.id, actorEmail: user.email, ip: await currentIpOrNull() },
      tx,
    );
  });
  return toSessionUser({ ...user, totpEnabledAt: enabledAt }, true);
}

/**
 * Deaktiviert TOTP; nur mit dem aktuellen Passwort. Wirft DomainError("invalid_credentials").
 * Andere Sitzungen des Kontos werden beendet: Eine Sitzung, die nach korrektem Passwort noch auf den
 * zweiten Faktor wartet (mfaVerified=false), wuerde ohne aktives TOTP sonst zur vollwertigen Sitzung.
 */
export async function disableTotp(password: string): Promise<SessionUser> {
  const ctx = await requireVerifiedSession();
  const { user } = ctx;
  await rateLimit(`password-check:${user.id}`, 5, WINDOW_SECONDS);
  const ok = user.passwordHash && typeof password === "string" ? await verifyPassword(password.slice(0, 1000), user.passwordHash) : await dummyVerify("");
  if (!ok) throw invalidCredentials();
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecretEncrypted: null, totpEnabledAt: null, updatedAt: new Date() }).where(eq(users.id, user.id));
    // Die aktuelle Sitzung ist durch requireVerifiedSession() bestaetigt; alle anderen (auch unbestaetigte) enden hier.
    await deleteUserSessions(user.id, { exceptSessionId: ctx.sessionId, tx });
    await writeAudit(
      { action: "auth.totp_disabled", entity: "user", entityId: user.id, actorId: user.id, actorEmail: user.email, ip: await currentIpOrNull() },
      tx,
    );
  });
  return toSessionUser({ ...user, totpEnabledAt: null, totpSecretEncrypted: null }, ctx.mfaVerified);
}
