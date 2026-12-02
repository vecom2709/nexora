import "server-only";
import { timingSafeEqual } from "node:crypto";
import { asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { invoices, orderItems, orders, shipments } from "@/db/schema";
import { hashToken } from "@/server/auth";
import type { OrderView } from "@/server/contracts";

type OrderRow = typeof orders.$inferSelect;

/** Baut die Kundenansicht fuer mehrere Bestellungen mit je einer Abfrage pro Tabelle. */
export async function buildOrderViews(db: DbOrTx, rows: OrderRow[]): Promise<OrderView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [items, ships, docs] = [
    await db.select().from(orderItems).where(inArray(orderItems.orderId, ids)).orderBy(asc(orderItems.position), asc(orderItems.name), asc(orderItems.id)),
    await db.select().from(shipments).where(inArray(shipments.orderId, ids)).orderBy(asc(shipments.shippedAt)),
    await db
      .select({ id: invoices.id, orderId: invoices.orderId, fullNumber: invoices.fullNumber, type: invoices.type })
      .from(invoices)
      .where(inArray(invoices.orderId, ids))
      .orderBy(asc(invoices.issuedAt)),
  ];
  return rows.map((o) => ({
    id: o.id,
    number: o.number,
    status: o.status,
    email: o.email,
    locale: o.locale,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    customerType: o.customerType,
    billingAddress: o.billingAddress,
    shippingAddress: o.shippingAddress,
    shippingMethodName: o.shippingMethodName,
    itemsNetCents: o.itemsNetCents,
    shippingNetCents: o.shippingNetCents,
    discountNetCents: o.discountNetCents,
    taxCents: o.taxCents,
    totalCents: o.totalCents,
    refundedCents: o.refundedCents,
    taxTreatment: o.taxTreatment,
    taxBreakdown: o.taxBreakdown,
    items: items
      .filter((i) => i.orderId === o.id)
      .map((i) => ({
        id: i.id,
        name: i.name,
        variantTitle: i.variantTitle,
        sku: i.sku,
        quantity: i.quantity,
        unitGrossCents: i.unitGrossCents,
        grossCents: i.grossCents,
        vatRateBp: i.vatRateBp,
      })),
    shipments: ships
      .filter((s) => s.orderId === o.id)
      .map((s) => ({ carrier: s.carrier, trackingNumber: s.trackingNumber, trackingUrl: s.trackingUrl, shippedAt: s.shippedAt })),
    invoices: docs.filter((d) => d.orderId === o.id).map((d) => ({ id: d.id, fullNumber: d.fullNumber, type: d.type })),
  }));
}

const DUMMY_HASH = "0".repeat(64);

/** Zeitkonstanter Vergleich zweier Hash-Zeichenketten. */
function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function getOrderByAccessToken(orderNumber: string, accessToken: string): Promise<OrderView | null> {
  const number = z.string().trim().min(1).max(40).safeParse(orderNumber);
  const token = z.string().min(16).max(256).safeParse(accessToken);
  if (!number.success || !token.success) return null;
  const db = await getDb();
  const order = (await db.select().from(orders).where(eq(orders.number, number.data.toUpperCase())).limit(1))[0];
  // Auch bei unbekannter Nummer vergleichen, damit die Antwortzeit nichts ueber deren Existenz verraet.
  const matches = hashesEqual(hashToken(token.data), order?.accessTokenHash ?? DUMMY_HASH);
  if (!order || !matches) return null;
  return (await buildOrderViews(db, [order]))[0] ?? null;
}

export async function getOrderById(orderId: string): Promise<OrderView | null> {
  if (!z.uuid().safeParse(orderId).success) return null;
  const db = await getDb();
  const order = (await db.select().from(orders).where(eq(orders.id, orderId)).limit(1))[0];
  if (!order) return null;
  return (await buildOrderViews(db, [order]))[0] ?? null;
}

export async function listOrdersForUser(userId: string): Promise<OrderView[]> {
  if (!z.uuid().safeParse(userId).success) return [];
  const db = await getDb();
  const rows = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt), desc(orders.number));
  return buildOrderViews(db, rows);
}

export type OrderPage = { items: OrderView[]; total: number; page: number; pageSize: number };

/** Bestellungen eines Kundenkontos, neueste zuerst, seitenweise (pageSize hoechstens 50). */
export async function listOrdersForUserPaged(userId: string, pagination?: { page?: number; pageSize?: number }): Promise<OrderPage> {
  const clamp = (value: number | undefined, fallback: number, max: number) =>
    typeof value === "number" && Number.isInteger(value) ? Math.min(Math.max(value, 1), max) : fallback;
  const page = clamp(pagination?.page, 1, 100_000);
  const pageSize = clamp(pagination?.pageSize, 10, 50);
  if (!z.uuid().safeParse(userId).success) return { items: [], total: 0, page, pageSize };
  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(orders).where(eq(orders.userId, userId));
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt), desc(orders.number))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: await buildOrderViews(db, rows), total: totalRow?.n ?? 0, page, pageSize };
}

/** Einzelne Bestellung eines Kundenkontos; null, wenn sie nicht existiert oder einem anderen Konto gehoert. */
export async function getOrderForUser(userId: string, orderNumber: string): Promise<OrderView | null> {
  const number = z.string().trim().min(1).max(40).safeParse(orderNumber);
  if (!z.uuid().safeParse(userId).success || !number.success) return null;
  const db = await getDb();
  const order = (await db.select().from(orders).where(eq(orders.number, number.data.toUpperCase())).limit(1))[0];
  if (!order || order.userId !== userId) return null;
  return (await buildOrderViews(db, [order]))[0] ?? null;
}
