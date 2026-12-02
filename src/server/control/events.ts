import "server-only";
import { and, count, desc, eq, gte, inArray, like, lt, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { controlEvents, users } from "@/db/schema";
import type { ControlEventInput, Paginated } from "@/server/contracts";
import { sanitizeErrorText } from "@/server/shared/sanitize";
import { parseControlInput } from "./validation";

export type ControlEventRow = typeof controlEvents.$inferSelect;
export type ControlSeverity = ControlEventRow["severity"];

const eventSchema = z.object({
  kind: z.string().trim().min(1).max(100).regex(/^[a-z0-9_.-]+$/, "kind: nur a-z, 0-9, _ . -"),
  severity: z.enum(["info", "warning", "critical"]).default("info"),
  message: z.string().trim().min(1).max(2000),
  data: z.record(z.string(), z.unknown()).optional(),
  entity: z.string().trim().max(100).nullish(),
  entityId: z.string().trim().max(200).nullish(),
  actorId: z.uuid().nullish(),
});

/** Schreibt einen Eintrag ins Ereignisprotokoll (mit tx in der Transaktion des Aufrufers). */
export async function recordEvent(event: ControlEventInput, tx?: DbOrTx): Promise<void> {
  const e = parseControlInput(eventSchema, event);
  const db = tx ?? (await getDb());
  await db.insert(controlEvents).values({
    kind: e.kind,
    severity: e.severity,
    message: sanitizeErrorText(e.message).slice(0, 2000),
    data: e.data ?? null,
    entity: e.entity ?? null,
    entityId: e.entityId ?? null,
    actorId: e.actorId ?? null,
  });
}

const listSchema = z
  .object({
    severity: z.enum(["info", "warning", "critical"]).optional(),
    /** Praefix, z. B. "purchase_order." oder exakte Art. */
    kind: z.string().trim().max(100).regex(/^[a-z0-9_.-]*$/).optional(),
    entity: z.string().trim().max(100).optional(),
    entityId: z.string().trim().max(200).optional(),
    from: z.date().optional(),
    to: z.date().optional(),
    page: z.number().int().min(1).max(10_000).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  })
  .prefault({});

export type ControlEventFilter = z.input<typeof listSchema>;

export async function listControlEvents(filter?: ControlEventFilter): Promise<Paginated<ControlEventRow>> {
  const f = parseControlInput(listSchema, filter);
  const conditions: SQL[] = [];
  if (f.severity) conditions.push(eq(controlEvents.severity, f.severity));
  if (f.kind) conditions.push(f.kind.endsWith(".") ? like(controlEvents.kind, `${f.kind}%`) : eq(controlEvents.kind, f.kind));
  if (f.entity) conditions.push(eq(controlEvents.entity, f.entity));
  if (f.entityId) conditions.push(eq(controlEvents.entityId, f.entityId));
  if (f.from) conditions.push(gte(controlEvents.createdAt, f.from));
  if (f.to) conditions.push(lt(controlEvents.createdAt, f.to));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const db = await getDb();
  const [total] = await db.select({ n: count() }).from(controlEvents).where(where);
  const items = await db
    .select()
    .from(controlEvents)
    .where(where)
    .orderBy(desc(controlEvents.createdAt), desc(controlEvents.id))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  return { items, total: Number(total?.n ?? 0), page: f.page, pageSize: f.pageSize };
}

/** Juengster Eintrag einer Art zu einer Entitaet (z. B. letzte Pruefung einer Lieferantenbestellung). */
export async function latestEventFor(entity: string, entityId: string, kinds: string[], db?: DbOrTx): Promise<ControlEventRow | null> {
  const conn = db ?? (await getDb());
  const rows = await conn
    .select()
    .from(controlEvents)
    .where(and(eq(controlEvents.entity, entity), eq(controlEvents.entityId, entityId)))
    .orderBy(desc(controlEvents.createdAt), desc(controlEvents.id))
    .limit(50);
  return rows.find((r) => kinds.includes(r.kind)) ?? null;
}

export type AutomationStats = {
  from: Date;
  to: Date;
  /** Anzahl je Ereignisart im Zeitraum. */
  byKind: Record<string, number>;
  bySeverity: Record<ControlSeverity, number>;
  purchaseOrders: { autoSent: number; approved: number; blocked: number; manualOverride: number };
  total: number;
};

/** Automatisierungsstatistik aus dem Ereignisprotokoll (Standard: letzte 30 Tage). */
export async function getAutomationStats(range?: { from?: Date; to?: Date }): Promise<AutomationStats> {
  const to = range?.to ?? new Date();
  const from = range?.from ?? new Date(to.getTime() - 30 * 86_400_000);
  const db = await getDb();
  const rows = await db
    .select({ kind: controlEvents.kind, severity: controlEvents.severity, n: count() })
    .from(controlEvents)
    .where(and(gte(controlEvents.createdAt, from), lt(controlEvents.createdAt, to)))
    .groupBy(controlEvents.kind, controlEvents.severity);
  const byKind: Record<string, number> = {};
  const bySeverity: Record<ControlSeverity, number> = { info: 0, warning: 0, critical: 0 };
  let total = 0;
  for (const r of rows) {
    const n = Number(r.n);
    byKind[r.kind] = (byKind[r.kind] ?? 0) + n;
    bySeverity[r.severity] += n;
    total += n;
  }
  return {
    from,
    to,
    byKind,
    bySeverity,
    purchaseOrders: {
      autoSent: byKind["purchase_order.auto_sent"] ?? 0,
      approved: byKind["purchase_order.approved"] ?? 0,
      blocked: byKind["purchase_order.blocked"] ?? 0,
      manualOverride: byKind["purchase_order.manual_override"] ?? 0,
    },
    total,
  };
}

/** Anzeigenamen der ausloesenden Benutzer (Name, sonst E-Mail) fuer das Ereignisprotokoll. */
export async function actorLabels(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  if (unique.length === 0) return new Map();
  const db = await getDb();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, unique));
  return new Map(rows.map((r) => [r.id, r.name?.trim() ? r.name : r.email]));
}
