import "server-only";
import { and, asc, desc, eq, gt, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { products, purchaseOrders, supplierSyncRuns, suppliers, variants, type FeedMapping } from "@/db/schema";
import { encryptSecret } from "@/server/auth";
import { DomainError } from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { hasAdapter } from "./adapters";
import type { SupplierRow } from "./adapters/types";
import { feedMappingSchema, type SyncStats } from "./feed/import";
import { parseInput, uuidSchema } from "./shared";

/** Lieferant fuer die Verwaltung - ohne Zugangsdaten; `hasCredentials` zeigt nur, ob welche hinterlegt sind. */
export type SupplierView = {
  id: string;
  code: string;
  name: string;
  type: SupplierRow["type"];
  adapter: string | null;
  orderEmail: string | null;
  feedUrl: string | null;
  feedMapping: FeedMapping | null;
  hasCredentials: boolean;
  country: string | null;
  vatNumber: string | null;
  leadTimeDays: number;
  autoForward: boolean;
  syncIntervalMinutes: number;
  lastSyncAt: Date | null;
  active: boolean;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function toView(row: SupplierRow): SupplierView {
  const { credentialsEncrypted, ...rest } = row;
  return { ...rest, hasCredentials: credentialsEncrypted !== null && credentialsEncrypted !== "" };
}

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v : null));

const feedUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => (v === undefined ? undefined : v ? v : null))
  .refine((v) => {
    if (v == null) return true;
    try {
      const u = new URL(v);
      return (u.protocol === "http:" || u.protocol === "https:") && u.username === "" && u.password === "";
    } catch {
      return false;
    }
  }, "Feed-URL muss eine http(s)-Adresse ohne eingebettete Zugangsdaten sein");

const orderEmailSchema = z
  .union([z.email().max(254), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v ? v.trim() : null));

const supplierFields = {
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,32}$/, "Code: 1-32 Zeichen aus A-Z, 0-9, _ und -")
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(1).max(200),
  type: z.enum(["manual", "csv_feed", "xml_feed", "api"]),
  adapter: nullableText(64),
  orderEmail: orderEmailSchema,
  feedUrl: feedUrlSchema,
  feedMapping: feedMappingSchema.nullish(),
  /** Zugangsdaten als Schluessel/Wert-Paare; werden ausschliesslich verschluesselt gespeichert. null = loeschen. */
  credentials: z.record(z.string().min(1).max(100), z.string().max(4000)).nullish(),
  country: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, "Land als ISO-Code mit zwei Buchstaben")
    .transform((v) => v.toUpperCase())
    .nullish(),
  vatNumber: nullableText(32),
  leadTimeDays: z.number().int().min(0).max(365),
  autoForward: z.boolean(),
  syncIntervalMinutes: z.number().int().min(0).max(43_200),
  active: z.boolean(),
  notes: nullableText(5000),
};

const createSchema = z.object({
  ...supplierFields,
  type: supplierFields.type.default("manual"),
  leadTimeDays: supplierFields.leadTimeDays.default(3),
  autoForward: supplierFields.autoForward.default(false),
  syncIntervalMinutes: supplierFields.syncIntervalMinutes.default(0),
  active: supplierFields.active.default(true),
});
const updateSchema = z.object(supplierFields).partial();

export type CreateSupplierInput = z.input<typeof createSchema>;
export type UpdateSupplierInput = z.input<typeof updateSchema>;

function assertConsistent(s: { type: SupplierRow["type"]; adapter: string | null; code: string }): void {
  if (s.type !== "api") return;
  if (!s.adapter) throw new DomainError("adapter_not_configured", `Lieferant ${s.code}: Typ "api" braucht einen Adapter-Schluessel`);
  if (!hasAdapter(s.adapter)) throw new DomainError("adapter_not_found", `Kein Lieferanten-Adapter "${s.adapter}" registriert`, { key: s.adapter });
}

function encryptCredentials(credentials: Record<string, string> | null | undefined): string | null | undefined {
  if (credentials === undefined) return undefined;
  if (credentials === null || Object.keys(credentials).length === 0) return null;
  return encryptSecret(JSON.stringify(credentials));
}

function isUniqueViolation(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur; i++) {
    if (typeof cur === "object" && cur !== null) {
      const o = cur as { code?: unknown; message?: unknown; cause?: unknown };
      if (o.code === "23505") return true;
      if (typeof o.message === "string" && o.message.includes("suppliers_code_uq")) return true;
      cur = o.cause;
    } else break;
  }
  return false;
}

export async function createSupplier(input: CreateSupplierInput): Promise<SupplierView> {
  const data = parseInput(createSchema, input);
  assertConsistent({ type: data.type, adapter: data.adapter ?? null, code: data.code });
  const db = await getDb();
  const { credentials, ...rest } = data;
  try {
    const [row] = await db
      .insert(suppliers)
      .values({ ...rest, credentialsEncrypted: encryptCredentials(credentials) ?? null })
      .returning();
    if (!row) throw new DomainError("supplier_not_saved", "Lieferant konnte nicht gespeichert werden");
    return toView(row);
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError("supplier_code_taken", `Lieferantencode ${data.code} ist bereits vergeben`, { code: data.code });
    throw e;
  }
}

export async function updateSupplier(supplierId: string, patch: UpdateSupplierInput): Promise<SupplierView> {
  const id = parseInput(uuidSchema, supplierId);
  const data = parseInput(updateSchema, patch);
  const db = await getDb();
  const [current] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
  if (!current) throw new DomainError("supplier_not_found", `Lieferant ${id} nicht gefunden`, { supplierId: id });
  assertConsistent({
    type: data.type ?? current.type,
    adapter: data.adapter !== undefined ? data.adapter : current.adapter,
    code: data.code ?? current.code,
  });
  const { credentials, ...rest } = data;
  const set: Partial<typeof suppliers.$inferInsert> = { updatedAt: new Date() };
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) (set as Record<string, unknown>)[key] = value;
  }
  const encrypted = encryptCredentials(credentials);
  if (encrypted !== undefined) set.credentialsEncrypted = encrypted;
  try {
    const [row] = await db.update(suppliers).set(set).where(eq(suppliers.id, id)).returning();
    if (!row) throw new DomainError("supplier_not_found", `Lieferant ${id} nicht gefunden`, { supplierId: id });
    return toView(row);
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError("supplier_code_taken", `Lieferantencode ${data.code ?? ""} ist bereits vergeben`, { code: data.code });
    throw e;
  }
}

export async function listSuppliers(filter?: { active?: boolean }): Promise<SupplierView[]> {
  const f = parseInput(z.object({ active: z.boolean().optional() }).prefault({}), filter);
  const db = await getDb();
  const rows = await db
    .select()
    .from(suppliers)
    .where(f.active === undefined ? undefined : eq(suppliers.active, f.active))
    .orderBy(asc(suppliers.name), asc(suppliers.code));
  return rows.map(toView);
}

export async function getSupplier(supplierId: string): Promise<SupplierView | null> {
  const id = parseInput(uuidSchema, supplierId);
  const db = await getDb();
  const [row] = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
  return row ? toView(row) : null;
}

export type SyncRunView = {
  id: string;
  supplierId: string;
  status: "running" | "succeeded" | "failed";
  stats: SyncStats | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

export async function listSyncRuns(supplierId: string, limit = 20): Promise<SyncRunView[]> {
  const id = parseInput(uuidSchema, supplierId);
  const max = parseInput(z.number().int().min(1).max(200), limit);
  const db = await getDb();
  return db.select().from(supplierSyncRuns).where(eq(supplierSyncRuns.supplierId, id)).orderBy(desc(supplierSyncRuns.startedAt)).limit(max);
}

export type SupplierStats = {
  supplierId: string;
  productCount: number;
  activeProductCount: number;
  variantCount: number;
  variantsInStock: number;
  /** Lagerwert zu Einkaufspreisen (Bestand x Einkaufspreis). */
  stockCostCents: number;
  purchaseOrders: { total: number; open: number; failed: number; inTransit: number; cancelled: number };
  /** Summe Warenkosten + Versandkosten aller nicht stornierten, uebermittelten POs. */
  purchaseVolumeCents: number;
  lastSync: { runId: string; status: "running" | "succeeded" | "failed"; startedAt: Date; finishedAt: Date | null } | null;
};

export async function getSupplierStats(supplierId: string): Promise<SupplierStats> {
  const id = parseInput(uuidSchema, supplierId);
  const db = await getDb();
  const [supplier] = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, id)).limit(1);
  if (!supplier) throw new DomainError("supplier_not_found", `Lieferant ${id} nicht gefunden`, { supplierId: id });

  const [productStats] = await db
    .select({
      productCount: sql<number>`count(*)::int`,
      activeProductCount: sql<number>`count(*) filter (where ${products.status} = 'active')::int`,
    })
    .from(products)
    .where(eq(products.supplierId, id));
  const [variantStats] = await db
    .select({
      variantCount: sql<number>`count(*)::int`,
      variantsInStock: sql<number>`count(*) filter (where ${variants.stock} > 0)::int`,
      stockCostCents: sql<number>`coalesce(sum(${variants.stock}::bigint * ${variants.costCents}::bigint), 0)::float8`,
    })
    .from(variants)
    .innerJoin(products, eq(variants.productId, products.id))
    .where(eq(products.supplierId, id));
  const poRows = await db
    .select({
      status: purchaseOrders.status,
      count: sql<number>`count(*)::int`,
      volume: sql<number>`coalesce(sum(${purchaseOrders.costCents}::bigint + ${purchaseOrders.shippingCostCents}::bigint), 0)::float8`,
    })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.supplierId, id))
    .groupBy(purchaseOrders.status);
  const po = { total: 0, open: 0, failed: 0, inTransit: 0, cancelled: 0 };
  let purchaseVolumeCents = 0;
  for (const r of poRows) {
    po.total += r.count;
    if (r.status === "pending") po.open += r.count;
    else if (r.status === "failed") po.failed += r.count;
    else if (r.status === "cancelled") po.cancelled += r.count;
    else if (r.status === "sent" || r.status === "confirmed" || r.status === "shipped") po.inTransit += r.count;
    if (r.status !== "pending" && r.status !== "failed" && r.status !== "cancelled") purchaseVolumeCents += Math.round(r.volume);
  }
  const [last] = await db
    .select({ runId: supplierSyncRuns.id, status: supplierSyncRuns.status, startedAt: supplierSyncRuns.startedAt, finishedAt: supplierSyncRuns.finishedAt })
    .from(supplierSyncRuns)
    .where(eq(supplierSyncRuns.supplierId, id))
    .orderBy(desc(supplierSyncRuns.startedAt))
    .limit(1);
  return {
    supplierId: id,
    productCount: productStats?.productCount ?? 0,
    activeProductCount: productStats?.activeProductCount ?? 0,
    variantCount: variantStats?.variantCount ?? 0,
    variantsInStock: variantStats?.variantsInStock ?? 0,
    stockCostCents: Math.round(variantStats?.stockCostCents ?? 0),
    purchaseOrders: po,
    purchaseVolumeCents,
    lastSync: last ?? null,
  };
}

/**
 * Reiht fuer alle faelligen Lieferanten (aktiv, Intervall > 0, abrufbarer Katalog) supplier.sync_feed ein.
 * Der dedupeKey haengt am letzten Abgleich und am Kalendertag: je Faelligkeit entsteht genau ein Job,
 * und ein haengengebliebener Job blockiert hoechstens bis zum naechsten Tag.
 */
export async function enqueueDueFeedSyncs(): Promise<number> {
  const db = await getDb();
  const now = new Date();
  const candidates = await db
    .select({
      id: suppliers.id,
      type: suppliers.type,
      adapter: suppliers.adapter,
      feedUrl: suppliers.feedUrl,
      syncIntervalMinutes: suppliers.syncIntervalMinutes,
      lastSyncAt: suppliers.lastSyncAt,
    })
    .from(suppliers)
    .where(and(eq(suppliers.active, true), gt(suppliers.syncIntervalMinutes, 0), ne(suppliers.type, "manual")));
  const day = now.toISOString().slice(0, 10);
  let enqueued = 0;
  for (const s of candidates) {
    const hasSource = s.type === "api" ? s.adapter !== null && hasAdapter(s.adapter) : s.feedUrl !== null && s.feedUrl !== "";
    if (!hasSource) continue;
    if (s.lastSyncAt && s.lastSyncAt.getTime() + s.syncIntervalMinutes * 60_000 > now.getTime()) continue;
    await enqueueJob("supplier.sync_feed", { supplierId: s.id }, { dedupeKey: `supplier.sync_feed:${s.id}:${s.lastSyncAt?.getTime() ?? 0}:${day}` });
    enqueued++;
  }
  return enqueued;
}

/** Lieferanten mit offenen (noch nicht uebermittelten) Bestellungen - fuer Hinweise in der Verwaltung. */
export async function countOpenPurchaseOrders(): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(purchaseOrders)
    .where(and(inArray(purchaseOrders.status, ["pending", "failed"]), isNotNull(purchaseOrders.supplierId)));
  return row?.count ?? 0;
}
