import "server-only";
import { and, asc, desc, eq, gt, gte, inArray, isNull, max, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLog, sessions, users } from "@/db/schema";
import { BACKOFFICE_ROLES, type UserRole } from "@/lib/permissions";

/**
 * Lesesicht fuer die Seite "Sicherheit": Zwei-Faktor-Status der Verwaltungskonten, aktive Sitzungen und
 * letzte fehlgeschlagene Anmeldungen (aus dem Audit-Log des Auth-Moduls). Prueft keine Berechtigung
 * (Aufrufer: users.manage). Sitzungen beendet das Auth-Modul (revokeSession, logoutAll).
 */

/** Deaktivierte Konten tragen eine Sperre bis 9999-12-31 (siehe Auth-Modul). */
const DEACTIVATED_FROM = new Date("9999-01-01T00:00:00.000Z");

export const FAILED_LOGIN_ACTIONS = [
  "auth.login_failed",
  "auth.account_locked",
  "auth.login_rejected_locked",
  "auth.login_rejected_deactivated",
  "auth.totp_failed",
] as const;

export type BackofficeAccountSecurity = {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  active: boolean;
  lockedUntil: Date | null;
  mfaEnabled: boolean;
  activeSessions: number;
  lastLoginAt: Date | null;
};

export async function listBackofficeAccountSecurity(now: Date = new Date()): Promise<BackofficeAccountSecurity[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(users)
    .where(and(inArray(users.role, [...BACKOFFICE_ROLES]), isNull(users.deletedAt)))
    .orderBy(asc(users.email));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const sessionCounts = await db
    .select({ userId: sessions.userId, n: sql<number>`count(*)::int` })
    .from(sessions)
    .where(and(inArray(sessions.userId, ids), gt(sessions.expiresAt, now)))
    .groupBy(sessions.userId);
  const lastLogins = await db
    .select({ userId: auditLog.entityId, at: max(auditLog.createdAt) })
    .from(auditLog)
    .where(and(eq(auditLog.action, "auth.login"), eq(auditLog.entity, "user"), inArray(auditLog.entityId, ids)))
    .groupBy(auditLog.entityId);
  const sessionsBy = new Map(sessionCounts.map((s) => [s.userId, Number(s.n)]));
  const loginBy = new Map(lastLogins.map((l) => [l.userId, l.at]));
  return rows.map((u) => {
    const deactivated = u.lockedUntil !== null && u.lockedUntil.getTime() >= DEACTIVATED_FROM.getTime();
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      active: !deactivated,
      lockedUntil: deactivated ? null : u.lockedUntil,
      mfaEnabled: u.totpEnabledAt !== null,
      activeSessions: sessionsBy.get(u.id) ?? 0,
      lastLoginAt: loginBy.get(u.id) ?? null,
    };
  });
}

export type ActiveSessionView = {
  id: string;
  userId: string;
  email: string;
  role: UserRole;
  createdAt: Date;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
  mfaVerified: boolean;
};

/** Aktive Sitzungen aller Verwaltungskonten, neueste zuerst. */
export async function listBackofficeSessions(now: Date = new Date(), limit = 200): Promise<ActiveSessionView[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      email: users.email,
      role: users.role,
      createdAt: sessions.createdAt,
      expiresAt: sessions.expiresAt,
      ip: sessions.ip,
      userAgent: sessions.userAgent,
      mfaVerified: sessions.mfaVerified,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(gt(sessions.expiresAt, now), inArray(users.role, [...BACKOFFICE_ROLES]), isNull(users.deletedAt)))
    .orderBy(desc(sessions.createdAt))
    .limit(Math.min(Math.max(limit, 1), 500));
  return rows.map((r) => ({ ...r, userAgent: r.userAgent ? r.userAgent.slice(0, 200) : null }));
}

export type FailedLoginView = {
  id: string;
  action: (typeof FAILED_LOGIN_ACTIONS)[number];
  userId: string | null;
  email: string | null;
  role: UserRole | null;
  ip: string | null;
  createdAt: Date;
  /** z. B. Anzahl der Fehlversuche oder Grund der Ablehnung. */
  failures: number | null;
  reason: string | null;
};

/** Fehlgeschlagene Anmeldungen und Sperren der letzten `days` Tage, neueste zuerst. */
export async function listFailedLogins(opts: { days?: number; limit?: number; now?: Date } = {}): Promise<FailedLoginView[]> {
  const now = opts.now ?? new Date();
  const days = Math.min(Math.max(opts.days ?? 30, 1), 365);
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
  const db = await getDb();
  const rows = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      entityId: auditLog.entityId,
      data: auditLog.data,
      ip: auditLog.ip,
      createdAt: auditLog.createdAt,
      email: users.email,
      role: users.role,
    })
    .from(auditLog)
    .leftJoin(users, sql`${users.id}::text = ${auditLog.entityId}`)
    .where(and(inArray(auditLog.action, [...FAILED_LOGIN_ACTIONS]), gte(auditLog.createdAt, new Date(now.getTime() - days * 86_400_000))))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
  return rows.map((r) => {
    const data = (r.data ?? {}) as Record<string, unknown>;
    return {
      id: r.id,
      action: r.action as FailedLoginView["action"],
      userId: r.entityId,
      email: r.email ?? null,
      role: r.role ?? null,
      ip: r.ip,
      createdAt: r.createdAt,
      failures: typeof data.failures === "number" ? data.failures : null,
      reason: typeof data.reason === "string" ? data.reason : null,
    };
  });
}

/** Eigentuemer der Sitzung (fuer die Rechtepruefung vor dem Beenden). */
export async function findSessionOwner(sessionId: string): Promise<{ userId: string; role: UserRole } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return null;
  const db = await getDb();
  const row = (
    await db
      .select({ userId: sessions.userId, role: users.role })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.id, sessionId))
      .limit(1)
  )[0];
  return row ?? null;
}

export async function findUserRole(userId: string): Promise<UserRole | null> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const db = await getDb();
  const row = (await db.select({ role: users.role }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1))[0];
  return row?.role ?? null;
}
