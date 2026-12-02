import "server-only";
import { and, asc, count, eq, ilike, inArray, isNull, lt, ne, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { users } from "@/db/schema";
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from "@/lib/countries";
import { DomainError } from "@/server/contracts";
import { currentIpOrNull, writeAudit } from "./audit";
import { assertPasswordPolicy, hashPassword } from "./password";
import { ADMIN_ROLES, BACKOFFICE_ROLES, canAssignRole, USER_ROLES } from "@/lib/permissions";
import { deleteUserSessions, requirePermission } from "./sessions";
import { DEACTIVATED_UNTIL, emailSchema, isDeactivated, parseInput, uuidSchema, type UserRole, type UserRow } from "./shared";

export type AdminUserView = {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  locale: string;
  active: boolean;
  /** Voruebergehende Anmeldesperre nach Fehlversuchen. */
  lockedUntil: Date | null;
  mfaEnabled: boolean;
  emailVerified: boolean;
  createdAt: Date;
};

function toAdminView(user: UserRow): AdminUserView {
  const deactivated = isDeactivated(user);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    locale: user.locale,
    active: !deactivated,
    lockedUntil: deactivated ? null : user.lockedUntil,
    mfaEnabled: user.totpEnabledAt !== null,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt,
  };
}

/** Bedingung "aktives, nicht geloeschtes Konto". */
function activeUser(): SQL {
  const notDeactivated = or(isNull(users.lockedUntil), lt(users.lockedUntil, DEACTIVATED_UNTIL));
  return and(isNull(users.deletedAt), notDeactivated) as SQL;
}

/**
 * Stellt sicher, dass nach dem Wegfall von `userId` noch ein aktives Konto mit Verwaltungsvollmacht
 * (owner oder admin) bleibt. Sperrt die Zeilen in der Transaktion, damit zwei gleichzeitige Aenderungen
 * sich nicht ueberholen. Wirft DomainError("last_admin").
 */
export async function assertNotLastAdmin(tx: DbOrTx, userId: string): Promise<void> {
  const admins = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.role, [...ADMIN_ROLES]), activeUser()))
    .for("update");
  if (!admins.some((a) => a.id !== userId)) {
    throw new DomainError("last_admin", "Der letzte Administrator kann nicht entfernt, herabgestuft oder deaktiviert werden.");
  }
}

/**
 * Der letzte aktive Eigentuemer kann nicht entfernt, herabgestuft oder deaktiviert werden.
 * Wirft DomainError("last_owner").
 */
export async function assertNotLastOwner(tx: DbOrTx, userId: string): Promise<void> {
  const owners = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "owner"), activeUser()))
    .for("update");
  if (!owners.some((o) => o.id !== userId)) {
    throw new DomainError("last_owner", "Der letzte Eigentuemer kann nicht entfernt, herabgestuft oder deaktiviert werden.");
  }
}

function isAdminLevel(role: string): boolean {
  return (ADMIN_ROLES as readonly string[]).includes(role);
}

/** Schutzregeln beim Wegfall einer Rolle (Deaktivierung, Loeschung). */
export async function assertRoleRemovable(tx: DbOrTx, user: Pick<UserRow, "id" | "role">): Promise<void> {
  if (user.role === "owner") await assertNotLastOwner(tx, user.id);
  if (isAdminLevel(user.role)) await assertNotLastAdmin(tx, user.id);
}

function ownerOnly(): DomainError {
  return new DomainError("forbidden", "Eigentuemer-Konten verwaltet nur der Eigentuemer.", { reason: "owner_only", permission: "owners.manage" });
}

const listSchema = z
  .object({
    role: z.enum(USER_ROLES).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(200).default(50),
  })
  .prefault({});

export type ListUsersQuery = z.input<typeof listSchema>;

/** Benutzerliste fuer die Verwaltung (Berechtigung users.manage). Geloeschte Konten erscheinen nicht. */
export async function listUsers(query?: ListUsersQuery): Promise<{ items: AdminUserView[]; total: number; page: number; pageSize: number }> {
  await requirePermission("users.manage");
  const q = parseInput(listSchema, query ?? {});
  const filters: SQL[] = [isNull(users.deletedAt)];
  if (q.role) filters.push(eq(users.role, q.role));
  if (q.search) {
    const pattern = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(ilike(users.email, pattern), ilike(users.name, pattern));
    if (match) filters.push(match);
  }
  const where = and(...filters);
  const db = await getDb();
  const total = (await db.select({ n: count() }).from(users).where(where))[0]?.n ?? 0;
  const rows = await db
    .select()
    .from(users)
    .where(where)
    .orderBy(asc(users.email))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return { items: rows.map(toAdminView), total, page: q.page, pageSize: q.pageSize };
}

const createStaffSchema = z.object({
  email: emailSchema,
  password: z.string().max(1000),
  name: z.string().trim().min(1).max(120).nullish(),
  role: z.enum(BACKOFFICE_ROLES),
  locale: z.enum(SUPPORTED_LOCALES).default(DEFAULT_LOCALE),
});

export type CreateStaffInput = z.input<typeof createStaffSchema>;

/**
 * Legt ein Verwaltungskonto an (Berechtigung users.manage; die Rolle owner vergibt nur der Eigentuemer).
 * Wirft DomainError("email_taken"), DomainError("weak_password") bzw. DomainError("forbidden").
 */
export async function createStaffUser(input: CreateStaffInput): Promise<AdminUserView> {
  const actor = await requirePermission("users.manage");
  const data = parseInput(createStaffSchema, input);
  if (!canAssignRole(actor.role, null, data.role)) throw ownerOnly();
  assertPasswordPolicy(data.password, { email: data.email, role: data.role });
  const passwordHash = await hashPassword(data.password);
  const ip = await currentIpOrNull();
  const db = await getDb();
  return db.transaction(async (tx) => {
    const now = new Date();
    const created = (
      await tx
        .insert(users)
        .values({
          email: data.email,
          passwordHash,
          role: data.role,
          name: data.name ?? null,
          locale: data.locale,
          // Vom Administrator angelegt: die Adresse gilt als geprueft.
          emailVerifiedAt: now,
        })
        .onConflictDoNothing()
        .returning()
    )[0];
    if (!created) throw new DomainError("email_taken", "Diese E-Mail-Adresse ist bereits vergeben.");
    await writeAudit(
      { action: "user.staff_created", entity: "user", entityId: created.id, data: { role: created.role }, actorId: actor.id, actorEmail: actor.email, ip },
      tx,
    );
    return toAdminView(created);
  });
}

async function loadForUpdate(tx: DbOrTx, userId: string): Promise<UserRow> {
  const user = (await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1).for("update"))[0];
  if (!user) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
  return user;
}

/**
 * Aendert die Rolle (Berechtigung users.manage). Eigentuemer-Konten und die Rolle owner verwaltet nur der
 * Eigentuemer; der letzte Eigentuemer und der letzte Administrator (owner/admin) bleiben geschuetzt.
 * Die Sitzungen des Kontos werden beendet, damit die neue Rolle sofort gilt.
 */
export async function setUserRole(userId: string, role: UserRole): Promise<AdminUserView> {
  const actor = await requirePermission("users.manage");
  const id = parseInput(uuidSchema, userId);
  const nextRole = parseInput(z.enum(USER_ROLES), role);
  const ip = await currentIpOrNull();
  const db = await getDb();
  return db.transaction(async (tx) => {
    const user = await loadForUpdate(tx, id);
    if (!canAssignRole(actor.role, user.role, nextRole)) throw ownerOnly();
    if (user.role === nextRole) return toAdminView(user);
    if (user.role === "owner") await assertNotLastOwner(tx, user.id);
    if (isAdminLevel(user.role) && !isAdminLevel(nextRole)) await assertNotLastAdmin(tx, user.id);
    const updated = (await tx.update(users).set({ role: nextRole, updatedAt: new Date() }).where(eq(users.id, user.id)).returning())[0];
    if (!updated) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
    await deleteUserSessions(user.id, { tx });
    await writeAudit(
      {
        action: "user.role_changed",
        entity: "user",
        entityId: user.id,
        data: { from: user.role, to: nextRole },
        actorId: actor.id,
        actorEmail: actor.email,
        ip,
      },
      tx,
    );
    return toAdminView(updated);
  });
}

/** Deaktiviert ein Konto (users.manage; Eigentuemer nur durch den Eigentuemer): Anmeldung gesperrt, alle Sitzungen beendet. */
export async function deactivateUser(userId: string): Promise<AdminUserView> {
  const actor = await requirePermission("users.manage");
  const id = parseInput(uuidSchema, userId);
  const ip = await currentIpOrNull();
  const db = await getDb();
  return db.transaction(async (tx) => {
    const user = await loadForUpdate(tx, id);
    if (!canAssignRole(actor.role, user.role, user.role)) throw ownerOnly();
    if (isDeactivated(user)) return toAdminView(user);
    await assertRoleRemovable(tx, user);
    const updated = (
      await tx.update(users).set({ lockedUntil: DEACTIVATED_UNTIL, failedLogins: 0, updatedAt: new Date() }).where(eq(users.id, user.id)).returning()
    )[0];
    if (!updated) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
    await deleteUserSessions(user.id, { tx });
    await writeAudit({ action: "user.deactivated", entity: "user", entityId: user.id, actorId: actor.id, actorEmail: actor.email, ip }, tx);
    return toAdminView(updated);
  });
}

/** Hebt Deaktivierung oder Anmeldesperre auf (users.manage; Eigentuemer nur durch den Eigentuemer). */
export async function reactivateUser(userId: string): Promise<AdminUserView> {
  const actor = await requirePermission("users.manage");
  const id = parseInput(uuidSchema, userId);
  const ip = await currentIpOrNull();
  const db = await getDb();
  return db.transaction(async (tx) => {
    const user = await loadForUpdate(tx, id);
    if (!canAssignRole(actor.role, user.role, user.role)) throw ownerOnly();
    const updated = (
      await tx.update(users).set({ lockedUntil: null, failedLogins: 0, updatedAt: new Date() }).where(eq(users.id, user.id)).returning()
    )[0];
    if (!updated) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
    await writeAudit({ action: "user.reactivated", entity: "user", entityId: user.id, actorId: actor.id, actorEmail: actor.email, ip }, tx);
    return toAdminView(updated);
  });
}

/** Anzahl aktiver Administratoren (owner/admin) ausser dem genannten Konto (z. B. fuer Hinweise in der Oberflaeche). */
export async function countOtherActiveAdmins(userId: string): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ n: count() })
    .from(users)
    .where(and(inArray(users.role, [...ADMIN_ROLES]), activeUser(), ne(users.id, userId)));
  return rows[0]?.n ?? 0;
}
