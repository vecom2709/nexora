import "server-only";
import { and, count, desc, eq, gte, ilike, like, lte, type SQL } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/db";
import { auditLog } from "@/db/schema";
import type { SessionUser } from "@/server/contracts";
import { getClientIp, UNKNOWN_IP } from "./request";

const REDACTED = "[redacted]";
const SENSITIVE_PARTS = [
  "password",
  "passwd",
  "pwd",
  "secret",
  "token",
  "authorization",
  "cookie",
  "apikey",
  "credential",
  "totp",
  "privatekey",
  "hash",
  "cvv",
  "cvc",
  "cardnumber",
];
// Bewusst nicht "code"/"key": Rabattcodes und Einstellungsschluessel sollen lesbar bleiben.
const SENSITIVE_EXACT = new Set(["otp", "pin", "mfacode", "otpcode", "pass", "passphrase"]);
const MAX_DEPTH = 6;
const MAX_STRING = 2000;
const MAX_ITEMS = 100;

function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SENSITIVE_EXACT.has(k) || SENSITIVE_PARTS.some((part) => k.includes(part));
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...` : value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Error) return { name: value.name, message: value.message.slice(0, MAX_STRING) };
  if (typeof value !== "object") return null;
  if (value instanceof Uint8Array) return REDACTED;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((v) => sanitizeValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, MAX_ITEMS)) {
    out[k] = isSensitiveKey(k) ? REDACTED : sanitizeValue(v, depth + 1);
  }
  return out;
}

/** Maskiert bekannte Geheimnis-Schluessel (Passwort, Token, Secret, Hash ...) rekursiv und begrenzt die Groesse. */
export function sanitizeAuditData(data: Record<string, unknown>): Record<string, unknown> {
  return sanitizeValue(data, 0) as Record<string, unknown>;
}

export type AuditEntry = {
  action: string;
  entity?: string | null;
  entityId?: string | null;
  data?: Record<string, unknown>;
  actorId?: string | null;
  actorEmail?: string | null;
  ip?: string | null;
};

/** Schreibt einen Audit-Eintrag mit explizitem Akteur und IP (auch innerhalb einer Transaktion oder aus Skripten). */
export async function writeAudit(entry: AuditEntry, tx?: DbOrTx): Promise<void> {
  const db = tx ?? (await getDb());
  await db.insert(auditLog).values({
    action: entry.action.slice(0, 200),
    entity: entry.entity ?? null,
    entityId: entry.entityId ?? null,
    data: entry.data ? sanitizeAuditData(entry.data) : null,
    actorId: entry.actorId ?? null,
    actorEmail: entry.actorEmail ?? null,
    ip: entry.ip && entry.ip !== UNKNOWN_IP ? entry.ip : null,
  });
}

/** IP der laufenden Anfrage; ausserhalb einer Anfrage (Worker, Skript) null. */
export async function currentIpOrNull(): Promise<string | null> {
  try {
    const ip = await getClientIp();
    return ip === UNKNOWN_IP ? null : ip;
  } catch {
    return null;
  }
}

/** Protokolliert sicherheits- und geschaeftsrelevante Aktionen im audit_log inkl. IP der Anfrage. */
export async function audit(input: {
  action: string;
  entity?: string;
  entityId?: string;
  data?: Record<string, unknown>;
  actor?: SessionUser | null;
}): Promise<void> {
  await writeAudit({
    action: input.action,
    entity: input.entity,
    entityId: input.entityId,
    data: input.data,
    actorId: input.actor?.id ?? null,
    actorEmail: input.actor?.email ?? null,
    ip: await currentIpOrNull(),
  });
}

/* ------------------------------------------------------------------ */
/* Lesen (Verwaltung)                                                  */
/* ------------------------------------------------------------------ */

export type AuditLogEntry = typeof auditLog.$inferSelect;
export type AuditLogFilter = {
  /** Exakte Aktion oder Praefix mit "*" am Ende, z. B. "refund.*". */
  action?: string;
  entity?: string;
  entityId?: string;
  actorId?: string;
  /** Teil der E-Mail-Adresse des Akteurs. */
  actorEmail?: string;
  from?: Date;
  to?: Date;
};
export type AuditLogPage = { items: AuditLogEntry[]; total: number; page: number; pageSize: number };

const likeEscape = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Audit-Log fuer die Verwaltung, neueste zuerst. Prueft keine Berechtigung (Aufrufer: requireAdmin/requireStaff). */
export async function listAuditLog(filter?: AuditLogFilter, pagination?: { page?: number; pageSize?: number }): Promise<AuditLogPage> {
  const clamp = (value: number | undefined, fallback: number, max: number) =>
    typeof value === "number" && Number.isInteger(value) ? Math.min(Math.max(value, 1), max) : fallback;
  const page = clamp(pagination?.page, 1, 100_000);
  const pageSize = clamp(pagination?.pageSize, 50, 200);
  const text = (value: string | undefined) => (typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, 200) : null);
  const date = (value: Date | undefined) => (value instanceof Date && !Number.isNaN(value.getTime()) ? value : null);

  const conditions: SQL[] = [];
  const action = text(filter?.action);
  if (action) conditions.push(action.endsWith("*") ? like(auditLog.action, `${likeEscape(action.slice(0, -1))}%`) : eq(auditLog.action, action));
  const entity = text(filter?.entity);
  if (entity) conditions.push(eq(auditLog.entity, entity));
  const entityId = text(filter?.entityId);
  if (entityId) conditions.push(eq(auditLog.entityId, entityId));
  const actorId = text(filter?.actorId);
  if (actorId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId)) return { items: [], total: 0, page, pageSize };
    conditions.push(eq(auditLog.actorId, actorId));
  }
  const actorEmail = text(filter?.actorEmail);
  if (actorEmail) conditions.push(ilike(auditLog.actorEmail, `%${likeEscape(actorEmail)}%`));
  const from = date(filter?.from);
  if (from) conditions.push(gte(auditLog.createdAt, from));
  const to = date(filter?.to);
  if (to) conditions.push(lte(auditLog.createdAt, to));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(auditLog).where(where);
  const items = await db
    .select()
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, total: totalRow?.n ?? 0, page, pageSize };
}
