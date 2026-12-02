import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orders, payments, refunds, returnRequests, shipments, supportTickets, users } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { DomainError, type Paginated } from "@/server/contracts";

/* ------------------------------------------------------------------ */
/* Kundenportal: Zahlungs-, Erstattungs- und Versandstatus             */
/* ------------------------------------------------------------------ */

export type PaymentStatusView = "pending" | "succeeded" | "failed" | "refunded" | "partially_refunded";

export type OrderServiceInfo = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  /** Hauptzahlung; null = noch keine Zahlung erfasst. */
  payment: { status: PaymentStatusView; method: string | null; amountCents: number; createdAt: Date } | null;
  refunds: { id: string; amountCents: number; status: "pending" | "succeeded" | "failed"; createdAt: Date }[];
  refundedCents: number;
  totalCents: number;
  shipments: {
    carrier: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    shippedAt: Date;
    deliveredAt: Date | null;
    state: "in_transit" | "delivered";
  }[];
  deliveredAt: Date | null;
};

type OrderRow = typeof orders.$inferSelect;

export async function buildOrderServiceInfo(order: OrderRow): Promise<OrderServiceInfo> {
  const db = await getDb();
  const [paymentRows, refundRows, shipmentRows] = await Promise.all([
    db.select().from(payments).where(eq(payments.orderId, order.id)).orderBy(asc(payments.createdAt)),
    db.select().from(refunds).where(eq(refunds.orderId, order.id)).orderBy(asc(refunds.createdAt)),
    db.select().from(shipments).where(eq(shipments.orderId, order.id)).orderBy(asc(shipments.shippedAt)),
  ]);
  const main = paymentRows.find((p) => order.stripePaymentIntentId !== null && p.stripePaymentIntentId === order.stripePaymentIntentId) ?? paymentRows.at(-1);
  return {
    orderId: order.id,
    orderNumber: order.number,
    orderStatus: order.status,
    payment: main ? { status: main.status, method: main.method, amountCents: main.amountCents, createdAt: main.createdAt } : null,
    refunds: refundRows.map((r) => ({ id: r.id, amountCents: r.amountCents, status: r.status, createdAt: r.createdAt })),
    refundedCents: order.refundedCents,
    totalCents: order.totalCents,
    shipments: shipmentRows.map((s) => {
      const deliveredAt = s.deliveredAt ?? (order.deliveredAt && shipmentRows.length === 1 ? order.deliveredAt : null);
      return {
        carrier: s.carrier,
        trackingNumber: s.trackingNumber,
        trackingUrl: s.trackingUrl,
        shippedAt: s.shippedAt,
        deliveredAt,
        state: deliveredAt ? ("delivered" as const) : ("in_transit" as const),
      };
    }),
    deliveredAt: order.deliveredAt,
  };
}

/** Status einer eigenen Bestellung (Besitzpruefung ueber orders.user_id); null fuer fremde/unbekannte Bestellungen. */
export async function getOrderServiceInfoForUser(userId: string, orderId: string): Promise<OrderServiceInfo | null> {
  if (!z.uuid().safeParse(userId).success || !z.uuid().safeParse(orderId).success) return null;
  const db = await getDb();
  const order = (await db.select().from(orders).where(eq(orders.id, orderId)).limit(1))[0];
  if (!order || order.userId !== userId) return null;
  return buildOrderServiceInfo(order);
}

/**
 * Bestell-ID fuer Gaeste anhand Bestellnummer + E-Mail der Bestellung (Bezug einer Gastanfrage).
 * null, wenn Nummer oder E-Mail nicht passen - beide Faelle sind nicht unterscheidbar.
 */
export async function findOrderIdByNumberAndEmail(orderNumber: string, email: string): Promise<string | null> {
  const number = z.string().trim().min(1).max(40).safeParse(orderNumber);
  const mail = z.string().trim().toLowerCase().max(320).safeParse(email);
  if (!number.success || !mail.success) return null;
  const db = await getDb();
  const order = (await db.select({ id: orders.id, email: orders.email }).from(orders).where(eq(orders.number, number.data.toUpperCase())).limit(1))[0];
  return order && order.email.trim().toLowerCase() === mail.data ? order.id : null;
}

/** Zahlungsstatus aller Bestellungen eines Kontos (Bestellliste). */
export async function listPaymentStatusesForUser(userId: string): Promise<Record<string, PaymentStatusView | null>> {
  if (!z.uuid().safeParse(userId).success) return {};
  const db = await getDb();
  const rows = await db
    .select({ orderId: orders.id, intent: orders.stripePaymentIntentId, paymentIntent: payments.stripePaymentIntentId, status: payments.status, createdAt: payments.createdAt })
    .from(orders)
    .leftJoin(payments, eq(payments.orderId, orders.id))
    .where(eq(orders.userId, userId))
    .orderBy(asc(payments.createdAt));
  const out: Record<string, PaymentStatusView | null> = {};
  for (const row of rows) {
    if (!(row.orderId in out)) out[row.orderId] = null;
    if (!row.status) continue;
    // Hauptzahlung gewinnt; sonst die juengste.
    if (row.intent && row.paymentIntent === row.intent) out[row.orderId] = row.status;
    else if (!row.intent || out[row.orderId] === null) out[row.orderId] = row.status;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Spracheinstellung (users.preferred_locale)                          */
/* ------------------------------------------------------------------ */

/** Ausdruecklich gewaehlte Shop-Sprache speichern (auch users.locale fuer Mails). */
export async function setPreferredLocale(userId: string, locale: Locale): Promise<void> {
  const id = z.uuid().safeParse(userId);
  const value = z.enum(SUPPORTED_LOCALES).safeParse(locale);
  if (!id.success || !value.success) throw new DomainError("validation", "Ungueltige Sprache");
  const db = await getDb();
  const updated = await db
    .update(users)
    .set({ preferredLocale: value.data, locale: value.data, updatedAt: new Date() })
    .where(and(eq(users.id, id.data), isNull(users.deletedAt)))
    .returning({ id: users.id });
  if (updated.length === 0) throw new DomainError("user_not_found", "Konto nicht gefunden");
}

export async function getPreferredLocale(userId: string): Promise<Locale | null> {
  if (!z.uuid().safeParse(userId).success) return null;
  const db = await getDb();
  const row = (await db.select({ preferredLocale: users.preferredLocale }).from(users).where(eq(users.id, userId)).limit(1))[0];
  const value = row?.preferredLocale;
  return value && (SUPPORTED_LOCALES as readonly string[]).includes(value) ? (value as Locale) : null;
}

/* ------------------------------------------------------------------ */
/* Verwaltung: Kundenliste und Kundendetail                            */
/* ------------------------------------------------------------------ */

/** Bestellungen, die als Umsatz zaehlen: bezahlt und nicht storniert. */
const REVENUE_EXCLUDED = ["pending_payment", "cancelled"] as const;

export type CustomerListItem = {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
  emailVerified: boolean;
  orderCount: number;
  /** Bezahlt abzueglich Erstattungen, in Cent. */
  revenueCents: number;
  lastOrderAt: Date | null;
  openTickets: number;
};

const listSchema = z.object({
  search: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export async function adminListCustomers(query: z.input<typeof listSchema> = {}): Promise<Paginated<CustomerListItem>> {
  const q = listSchema.parse(query);
  const filters: SQL[] = [eq(users.role, "customer"), isNull(users.deletedAt)];
  if (q.search) {
    const pattern = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(ilike(users.email, pattern), ilike(users.name, pattern));
    if (match) filters.push(match);
  }
  const where = and(...filters);
  const db = await getDb();
  const [totalRow] = await db.select({ n: count() }).from(users).where(where);
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name, createdAt: users.createdAt, emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt), asc(users.email))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const ids = rows.map((r) => r.id);
  const stats = ids.length
    ? await db
        .select({
          userId: orders.userId,
          orderCount: count(),
          revenue: sql<string>`coalesce(sum(case when ${orders.paidAt} is not null and ${orders.status} not in ('pending_payment','cancelled') then ${orders.totalCents} - ${orders.refundedCents} else 0 end), 0)`,
          lastOrderAt: sql<Date | string | null>`max(${orders.createdAt})`,
        })
        .from(orders)
        .where(inArray(orders.userId, ids))
        .groupBy(orders.userId)
    : [];
  const tickets = ids.length
    ? await db
        .select({ userId: supportTickets.userId, n: count() })
        .from(supportTickets)
        .where(and(inArray(supportTickets.userId, ids), inArray(supportTickets.status, ["open", "waiting_customer", "waiting_staff"])))
        .groupBy(supportTickets.userId)
    : [];
  const statsById = new Map(stats.map((s) => [s.userId, s]));
  const ticketsById = new Map(tickets.map((t) => [t.userId, t.n]));
  return {
    items: rows.map((row) => {
      const stat = statsById.get(row.id);
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        createdAt: row.createdAt,
        emailVerified: row.emailVerifiedAt !== null,
        orderCount: stat?.orderCount ?? 0,
        revenueCents: Number(stat?.revenue ?? 0),
        lastOrderAt: stat?.lastOrderAt ? new Date(stat.lastOrderAt) : null,
        openTickets: ticketsById.get(row.id) ?? 0,
      };
    }),
    total: totalRow?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export type CustomerDetail = {
  id: string;
  email: string;
  name: string | null;
  locale: string;
  preferredLocale: string | null;
  createdAt: Date;
  emailVerifiedAt: Date | null;
  marketingConsentAt: Date | null;
  orders: { id: string; number: string; status: string; totalCents: number; refundedCents: number; createdAt: Date; paidAt: Date | null }[];
  revenueCents: number;
  paidOrderCount: number;
  refundedCents: number;
  tickets: { id: string; number: string; subject: string; status: string; type: string; lastMessageAt: Date | null }[];
  returns: { id: string; number: string; kind: string; status: string; orderNumber: string; createdAt: Date }[];
};

export async function adminGetCustomer(userId: string): Promise<CustomerDetail | null> {
  if (!z.uuid().safeParse(userId).success) return null;
  const db = await getDb();
  const user = (await db.select().from(users).where(and(eq(users.id, userId), eq(users.role, "customer"))).limit(1))[0];
  if (!user || user.deletedAt) return null;
  const [orderRows, ticketRows, returnRows] = await Promise.all([
    db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt)),
    db
      .select({ id: supportTickets.id, number: supportTickets.number, subject: supportTickets.subject, status: supportTickets.status, type: supportTickets.type, lastMessageAt: supportTickets.lastMessageAt })
      .from(supportTickets)
      .where(eq(supportTickets.userId, userId))
      .orderBy(desc(supportTickets.lastMessageAt)),
    db
      .select({ id: returnRequests.id, number: returnRequests.number, kind: returnRequests.kind, status: returnRequests.status, orderNumber: orders.number, createdAt: returnRequests.createdAt })
      .from(returnRequests)
      .innerJoin(orders, eq(orders.id, returnRequests.orderId))
      .where(eq(orders.userId, userId))
      .orderBy(desc(returnRequests.createdAt)),
  ]);
  const revenueOrders = orderRows.filter((o) => o.paidAt !== null && !(REVENUE_EXCLUDED as readonly string[]).includes(o.status));
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    locale: user.locale,
    preferredLocale: user.preferredLocale,
    createdAt: user.createdAt,
    emailVerifiedAt: user.emailVerifiedAt,
    marketingConsentAt: user.marketingConsentAt,
    orders: orderRows.map((o) => ({ id: o.id, number: o.number, status: o.status, totalCents: o.totalCents, refundedCents: o.refundedCents, createdAt: o.createdAt, paidAt: o.paidAt })),
    revenueCents: revenueOrders.reduce((sum, o) => sum + o.totalCents - o.refundedCents, 0),
    paidOrderCount: revenueOrders.length,
    refundedCents: orderRows.reduce((sum, o) => sum + o.refundedCents, 0),
    tickets: ticketRows,
    returns: returnRows,
  };
}

/** Anzahl Gastbestellungen (ohne Konto) - nur als Hinweis in der Kundenliste. */
export async function countGuestOrders(): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: count() })
    .from(orders)
    .where(and(isNull(orders.userId), isNotNull(orders.paidAt), notInArray(orders.status, [...REVENUE_EXCLUDED])));
  return row?.n ?? 0;
}
