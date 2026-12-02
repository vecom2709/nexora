import "server-only";
import { and, desc, eq, lt, ne } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb, type DbOrTx } from "@/db";
import { authTokens, sessions, users } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError, type SessionUser } from "@/server/contracts";
import { hashToken, randomToken } from "./crypto";
import { purgeRateLimits } from "./rate-limit";
import { can, isAdminRole, isBackofficeRole, isStaffRole, type Permission } from "@/lib/permissions";
import { isDeactivated, parseInput, toSessionUser, uuidSchema, type UserRole, type UserRow } from "./shared";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Laufzeit ohne Aktivitaet (gleitend verlaengert) und harte Obergrenze je Sitzung. */
export const SESSION_POLICY = {
  customer: { idleMs: 30 * DAY, absoluteMs: 180 * DAY, refreshAfterMs: HOUR },
  staff: { idleMs: 12 * HOUR, absoluteMs: 7 * DAY, refreshAfterMs: 5 * MINUTE },
  /** Sitzung, die noch auf den zweiten Faktor wartet: kurz und ohne Verlaengerung. */
  mfaPendingMs: 15 * MINUTE,
} as const;

function policyFor(role: UserRole) {
  return role === "customer" ? SESSION_POLICY.customer : SESSION_POLICY.staff;
}

function isProduction(): boolean {
  return env().NODE_ENV === "production";
}

/** "__Host-session" in Produktion; in Entwicklung/Test ohne Praefix (das Praefix verlangt HTTPS). */
export function sessionCookieName(): string {
  return isProduction() ? "__Host-session" : "session";
}

export function sessionCookieOptions(maxAgeSeconds: number): {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
} {
  return { httpOnly: true, secure: isProduction(), sameSite: "lax", path: "/", maxAge: maxAgeSeconds };
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

async function readSessionToken(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(sessionCookieName())?.value;
  return value && TOKEN_PATTERN.test(value) ? value : null;
}

export type SessionContext = {
  sessionId: string;
  user: UserRow;
  /** Rohwert der Sitzung; bei aktivem TOTP false, bis der zweite Faktor bestaetigt ist. */
  mfaVerified: boolean;
  createdAt: Date;
  expiresAt: Date;
};

/**
 * Legt eine neue Sitzung an und setzt das Cookie. Nur in Server Actions / Route-Handlern aufrufbar
 * (Cookies lassen sich beim Rendern nicht setzen).
 */
export async function issueSession(
  user: UserRow,
  meta: { ip?: string | null; userAgent?: string | null },
  opts: { mfaVerified: boolean },
): Promise<{ sessionId: string }> {
  const policy = policyFor(user.role);
  const pending = user.totpEnabledAt !== null && !opts.mfaVerified;
  const now = Date.now();
  const token = randomToken(32);
  const db = await getDb();
  const rows = await db
    .insert(sessions)
    .values({
      tokenHash: hashToken(token),
      userId: user.id,
      mfaVerified: opts.mfaVerified,
      createdAt: new Date(now),
      expiresAt: new Date(now + (pending ? SESSION_POLICY.mfaPendingMs : policy.idleMs)),
      ip: meta.ip && meta.ip !== "unknown" ? meta.ip.slice(0, 64) : null,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    })
    .returning({ id: sessions.id });
  const row = rows[0];
  if (!row) throw new DomainError("session_create_failed", "Sitzung konnte nicht angelegt werden.");
  const store = await cookies();
  // Das Cookie lebt bis zur harten Obergrenze; die Leerlaufzeit setzt die Datenbank durch.
  const maxAgeMs = pending ? SESSION_POLICY.mfaPendingMs : policy.absoluteMs;
  store.set(sessionCookieName(), token, sessionCookieOptions(Math.floor(maxAgeMs / 1000)));
  return { sessionId: row.id };
}

/** Loescht die Sitzung des aktuellen Cookies (Rotation, Abmeldung) und das Cookie selbst. */
export async function destroyCurrentSession(): Promise<{ userId: string } | null> {
  const store = await cookies();
  const name = sessionCookieName();
  const value = store.get(name)?.value;
  if (value === undefined) return null;
  store.delete(name);
  if (!TOKEN_PATTERN.test(value)) return null;
  const db = await getDb();
  const rows = await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(value))).returning({ userId: sessions.userId });
  return rows[0] ?? null;
}

/**
 * Liest und prueft die Sitzung des aktuellen Cookies. Abgelaufene Sitzungen werden entfernt,
 * aktive gleitend verlaengert (hoechstens bis zur harten Obergrenze).
 */
export async function getSessionContext(): Promise<SessionContext | null> {
  const token = await readSessionToken();
  if (!token) return null;
  const db = await getDb();
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const { session, user } = row;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now || user.deletedAt !== null || isDeactivated(user)) {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    return null;
  }
  const policy = policyFor(user.role);
  const absoluteEnd = session.createdAt.getTime() + policy.absoluteMs;
  if (absoluteEnd <= now) {
    await db.delete(sessions).where(eq(sessions.id, session.id));
    return null;
  }
  let expiresAt = session.expiresAt;
  const pending = user.totpEnabledAt !== null && !session.mfaVerified;
  if (!pending && expiresAt.getTime() - now < policy.idleMs - policy.refreshAfterMs) {
    const next = new Date(Math.min(now + policy.idleMs, absoluteEnd));
    if (next.getTime() > expiresAt.getTime()) {
      await db.update(sessions).set({ expiresAt: next }).where(eq(sessions.id, session.id));
      expiresAt = next;
    }
  }
  return { sessionId: session.id, user, mfaVerified: session.mfaVerified, createdAt: session.createdAt, expiresAt };
}

/** Aktueller Benutzer aus dem Session-Cookie (Server Components / Route Handler / Server Actions). */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const ctx = await getSessionContext();
  return ctx ? toSessionUser(ctx.user, ctx.mfaVerified) : null;
}

function mfaRequired(): DomainError {
  return new DomainError("forbidden", "Zweiter Faktor fehlt in dieser Sitzung.", { reason: "mfa_required" });
}

/**
 * Wirft DomainError("unauthenticated") ohne Sitzung und DomainError("forbidden", ..., { reason: "mfa_required" }),
 * solange bei aktivem TOTP der zweite Faktor fehlt.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
  if (user.mfaEnabled && !user.mfaVerified) throw mfaRequired();
  return user;
}

/**
 * Bisherige Verwaltungsseiten: owner, admin, staff, support mit bestaetigtem zweiten Faktor (falls aktiviert).
 * accounting und commercialista bestehen requireStaff NICHT (sie erhalten Zugriff ueber requirePermission).
 * Wirft DomainError("forbidden").
 */
export async function requireStaff(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
  if (!isStaffRole(user.role)) throw new DomainError("forbidden", "Kein Zugriff auf die Verwaltung.");
  if (user.mfaEnabled && !user.mfaVerified) throw mfaRequired();
  return user;
}

/** owner oder admin. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireStaff();
  if (!isAdminRole(user.role)) throw new DomainError("forbidden", "Nur fuer Administratoren.");
  return user;
}

/**
 * Jede Backoffice-Rolle (owner, admin, staff, support, accounting, commercialista) mit bestaetigtem zweiten
 * Faktor (falls aktiviert). Fuer das Verwaltungs-Layout und die Sprachumschaltung; Seiten pruefen zusaetzlich
 * ihre konkrete Berechtigung mit requirePermission().
 */
export async function requireBackoffice(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
  if (!isBackofficeRole(user.role)) throw new DomainError("forbidden", "Kein Zugriff auf die Verwaltung.");
  if (user.mfaEnabled && !user.mfaVerified) throw mfaRequired();
  return user;
}

/**
 * Prueft eine Berechtigung aus der Matrix (src/lib/permissions.ts): Sitzung, Backoffice-Rolle mit der
 * Berechtigung, zweiter Faktor bestaetigt (falls aktiviert - wie requireStaff).
 * Wirft DomainError("unauthenticated") bzw. DomainError("forbidden", ..., { permission } | { reason: "mfa_required" }).
 */
export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
  if (!isBackofficeRole(user.role) || !can(user.role, permission)) {
    throw new DomainError("forbidden", "Keine Berechtigung fuer diese Aktion.", { permission });
  }
  if (user.mfaEnabled && !user.mfaVerified) throw mfaRequired();
  return user;
}

/** Wie requirePermission, aber es genuegt eine der genannten Berechtigungen. */
export async function requireAnyPermission(permissions: readonly Permission[]): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new DomainError("unauthenticated", "Anmeldung erforderlich.");
  if (!isBackofficeRole(user.role) || !permissions.some((p) => can(user.role, p))) {
    throw new DomainError("forbidden", "Keine Berechtigung fuer diese Aktion.", { permissions: [...permissions] });
  }
  if (user.mfaEnabled && !user.mfaVerified) throw mfaRequired();
  return user;
}

type RedirectTargets = { loginPath: string; mfaPath?: string };

/**
 * Muss mit FORBIDDEN_DIGEST_PREFIX in src/components/admin/control/route-error.tsx uebereinstimmen.
 * Next ersetzt die Fehlermeldung in Produktion, behaelt aber einen gesetzten digest: so zeigen die
 * Fehlergrenzen auch dort "Keine Berechtigung" statt eines allgemeinen Fehlers.
 */
export const FORBIDDEN_DIGEST_PREFIX = "NEXORA_FORBIDDEN";

/** Setzt den digest fuer fehlende Berechtigung (nicht fuer den fehlenden zweiten Faktor, der umgeleitet wird). */
export function markForbiddenDigest(err: DomainError): DomainError {
  if (err.code === "forbidden" && err.details?.reason !== "mfa_required") {
    (err as { digest?: string }).digest = `${FORBIDDEN_DIGEST_PREFIX};${crypto.randomUUID()}`;
  }
  return err;
}

/** next/navigation wird erst hier geladen: ausserhalb von Next (Worker, Skripte) laesst es sich nicht importieren. */
async function redirectFor(err: unknown, targets: RedirectTargets): Promise<never> {
  if (err instanceof DomainError) {
    const { redirect } = await import("next/navigation");
    if (err.code === "unauthenticated") redirect(targets.loginPath);
    if (err.code === "forbidden" && err.details?.reason === "mfa_required") redirect(targets.mfaPath ?? targets.loginPath);
    if (err.code === "forbidden") markForbiddenDigest(err);
  }
  throw err;
}

/** Fuer Seiten/Layouts: leitet statt eines Fehlers zur Anmeldung bzw. zur Abfrage des zweiten Faktors um. */
export async function requireUserOrRedirect(targets: RedirectTargets): Promise<SessionUser> {
  try {
    return await requireUser();
  } catch (err) {
    return redirectFor(err, targets);
  }
}

/** Wie requireStaff, aber mit Umleitung; fehlende Berechtigung bleibt DomainError("forbidden"). */
export async function requireStaffOrRedirect(targets: RedirectTargets): Promise<SessionUser> {
  try {
    return await requireStaff();
  } catch (err) {
    return redirectFor(err, targets);
  }
}

export async function requireAdminOrRedirect(targets: RedirectTargets): Promise<SessionUser> {
  try {
    return await requireAdmin();
  } catch (err) {
    return redirectFor(err, targets);
  }
}

/** Fuer Seiten/Layouts: wie requirePermission mit Umleitung bei fehlender Anmeldung bzw. fehlendem zweiten Faktor. */
export async function requirePermissionOrRedirect(permission: Permission, targets: RedirectTargets): Promise<SessionUser> {
  try {
    return await requirePermission(permission);
  } catch (err) {
    return redirectFor(err, targets);
  }
}

export async function requireBackofficeOrRedirect(targets: RedirectTargets): Promise<SessionUser> {
  try {
    return await requireBackoffice();
  } catch (err) {
    return redirectFor(err, targets);
  }
}

/** Beendet alle Sitzungen eines Benutzers, optional ausser einer (z. B. der aktuellen). */
export async function deleteUserSessions(userId: string, opts: { exceptSessionId?: string | null; tx?: DbOrTx } = {}): Promise<number> {
  const db = opts.tx ?? (await getDb());
  const where = opts.exceptSessionId
    ? and(eq(sessions.userId, userId), ne(sessions.id, opts.exceptSessionId))
    : eq(sessions.userId, userId);
  const rows = await db.delete(sessions).where(where).returning({ id: sessions.id });
  return rows.length;
}

/** Abmelden auf allen Geraeten. Mit keepCurrent bleibt die Sitzung des aktuellen Cookies bestehen. */
export async function logoutAll(userId: string, opts: { keepCurrent?: boolean } = {}): Promise<number> {
  const id = parseInput(uuidSchema, userId);
  const ctx = await getSessionContext();
  const ownSession = ctx && ctx.user.id === id ? ctx.sessionId : null;
  const removed = await deleteUserSessions(id, { exceptSessionId: opts.keepCurrent ? ownSession : null });
  if (ownSession && !opts.keepCurrent) {
    const store = await cookies();
    store.delete(sessionCookieName());
  }
  return removed;
}

export type SessionInfo = {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
  mfaVerified: boolean;
  current: boolean;
};

/** Aktive Sitzungen eines Benutzers (fuer "Angemeldete Geraete"). */
export async function listSessions(userId: string): Promise<SessionInfo[]> {
  const id = parseInput(uuidSchema, userId);
  const db = await getDb();
  const token = await readSessionToken();
  const currentHash = token ? hashToken(token) : null;
  const rows = await db.select().from(sessions).where(eq(sessions.userId, id)).orderBy(desc(sessions.createdAt));
  const now = Date.now();
  return rows
    .filter((s) => s.expiresAt.getTime() > now)
    .map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      ip: s.ip,
      userAgent: s.userAgent,
      mfaVerified: s.mfaVerified,
      current: s.tokenHash === currentHash,
    }));
}

/** Beendet eine einzelne Sitzung des Benutzers. Liefert false, wenn sie nicht (mehr) existiert. */
export async function revokeSession(userId: string, sessionId: string): Promise<boolean> {
  const uid = parseInput(uuidSchema, userId);
  const sid = parseInput(uuidSchema, sessionId);
  const db = await getDb();
  const rows = await db.delete(sessions).where(and(eq(sessions.id, sid), eq(sessions.userId, uid))).returning({ id: sessions.id });
  return rows.length > 0;
}

/**
 * Einzige Aufraeumfunktion fuer Anmeldedaten (der Job maintenance.cleanup ruft sie auf): abgelaufene Sitzungen,
 * abgelaufene Einmal-Tokens und Rate-Limit-Fenster, die aelter als ein Tag sind (laengstes Fenster: 24 h).
 */
export async function cleanupExpiredAuthData(now: Date = new Date()): Promise<{ sessions: number; authTokens: number; rateLimits: number }> {
  const db = await getDb();
  const expiredSessions = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id });
  const oldTokens = await db.delete(authTokens).where(lt(authTokens.expiresAt, now)).returning({ id: authTokens.id });
  const limits = await purgeRateLimits(new Date(now.getTime() - DAY));
  return { sessions: expiredSessions.length, authTokens: oldTokens.length, rateLimits: limits };
}
