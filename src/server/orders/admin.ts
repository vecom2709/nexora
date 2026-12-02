import "server-only";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { invoices, orderItems, orders, payments, purchaseOrders, refunds, shipments, suppliers } from "@/db/schema";
import { roundHalfUp } from "@/lib/money";
import { DomainError } from "@/server/contracts";
import { businessDate } from "./numbers";
import { ORDER_STATUSES, ORDER_TRANSITIONS, type OrderStatus } from "./transitions";

type OrderRow = typeof orders.$inferSelect;

export type AdminOrderListItem = {
  id: string;
  number: string;
  status: OrderStatus;
  email: string;
  customerName: string;
  customerType: "b2c" | "b2b";
  shipToCountry: string;
  totalCents: number;
  refundedCents: number;
  itemCount: number;
  createdAt: Date;
  paidAt: Date | null;
};

export type OrderMargin = {
  /** Netto-Erloes: Positionen - Rabatt + Versand. */
  revenueNetCents: number;
  /** Netto-Anteil der Erstattungen (anteilig zum Bruttobetrag). */
  refundedNetCents: number;
  costOfGoodsCents: number;
  supplierShippingCents: number;
  paymentFeeCents: number;
  marginCents: number;
  /** Marge in Basispunkten des Netto-Erloeses. */
  marginBp: number;
};

export type AdminOrderDetail = {
  order: Omit<OrderRow, "accessTokenHash">;
  items: (typeof orderItems.$inferSelect)[];
  payments: (typeof payments.$inferSelect)[];
  refunds: (typeof refunds.$inferSelect)[];
  purchaseOrders: ((typeof purchaseOrders.$inferSelect) & { supplierName: string | null })[];
  shipments: (typeof shipments.$inferSelect)[];
  invoices: { id: string; type: string; fullNumber: string; issuedAt: Date; totalCents: number; sdiStatus: string }[];
  margin: OrderMargin;
  allowedTransitions: readonly OrderStatus[];
};

const listSchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  from: z.date().optional(),
  to: z.date().optional(),
  search: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(25),
});
export type AdminOrderListQuery = z.input<typeof listSchema>;

function validationError(error: z.ZodError): DomainError {
  return new DomainError("validation_failed", "Eingaben unvollstaendig oder ungueltig", {
    issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
}

/** Bestellliste: Filter nach Status, Erstellzeitraum (from inklusiv, to exklusiv), Suche in Nummer/E-Mail. */
export async function adminListOrders(
  query: AdminOrderListQuery = {},
): Promise<{ items: AdminOrderListItem[]; total: number; page: number; pageSize: number }> {
  const parsed = listSchema.safeParse(query);
  if (!parsed.success) throw validationError(parsed.error);
  const q = parsed.data;
  const conditions: SQL[] = [];
  if (q.status) conditions.push(eq(orders.status, q.status));
  if (q.from) conditions.push(gte(orders.createdAt, q.from));
  if (q.to) conditions.push(lt(orders.createdAt, q.to));
  if (q.search) {
    // LIKE-Sonderzeichen der Eingabe woertlich nehmen.
    const pattern = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const match = or(ilike(orders.number, pattern), ilike(orders.email, pattern));
    if (match) conditions.push(match);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const db = await getDb();
  const total = (await db.select({ n: count() }).from(orders).where(where))[0]?.n ?? 0;
  const rows = await db
    .select()
    .from(orders)
    .where(where)
    .orderBy(desc(orders.createdAt), desc(orders.number))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const ids = rows.map((r) => r.id);
  const counts = ids.length
    ? await db
        .select({ orderId: orderItems.orderId, quantity: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`.mapWith(Number) })
        .from(orderItems)
        .where(inArray(orderItems.orderId, ids))
        .groupBy(orderItems.orderId)
    : [];
  return {
    items: rows.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      email: o.email,
      customerName: o.billingAddress.company || o.billingAddress.name,
      customerType: o.customerType,
      shipToCountry: o.shippingAddress.country,
      totalCents: o.totalCents,
      refundedCents: o.refundedCents,
      itemCount: counts.find((c) => c.orderId === o.id)?.quantity ?? 0,
      createdAt: o.createdAt,
      paidAt: o.paidAt,
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Netto-Anteil eines erstatteten Bruttobetrags, anteilig zur Bestellung. */
function refundedNetOf(revenueNetCents: number, totalCents: number, refundedCents: number): number {
  if (totalCents <= 0 || refundedCents <= 0) return 0;
  return roundHalfUp((revenueNetCents * Math.min(refundedCents, totalCents)) / totalCents);
}

/** Wareneinsatz faellt nicht an, wenn vor dem Versand storniert oder voll erstattet wurde. */
function goodsCostApplies(o: Pick<OrderRow, "status" | "shippedAt">): boolean {
  return !((o.status === "refunded" || o.status === "cancelled") && o.shippedAt === null);
}

export async function adminGetOrder(orderId: string): Promise<AdminOrderDetail | null> {
  if (!z.uuid().safeParse(orderId).success) return null;
  const db = await getDb();
  const row = (await db.select().from(orders).where(eq(orders.id, orderId)).limit(1))[0];
  if (!row) return null;
  const { accessTokenHash: _hash, ...order } = row;
  void _hash;

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.position), asc(orderItems.name), asc(orderItems.id));
  const paymentRows = await db.select().from(payments).where(eq(payments.orderId, orderId)).orderBy(asc(payments.createdAt));
  const refundRows = await db.select().from(refunds).where(eq(refunds.orderId, orderId)).orderBy(asc(refunds.createdAt));
  const poRows = await db
    .select({ po: purchaseOrders, supplierName: suppliers.name })
    .from(purchaseOrders)
    .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .where(eq(purchaseOrders.orderId, orderId))
    .orderBy(asc(purchaseOrders.number));
  const shipmentRows = await db.select().from(shipments).where(eq(shipments.orderId, orderId)).orderBy(asc(shipments.shippedAt));
  const invoiceRows = await db
    .select({
      id: invoices.id,
      type: invoices.type,
      fullNumber: invoices.fullNumber,
      issuedAt: invoices.issuedAt,
      totalCents: invoices.totalCents,
      sdiStatus: invoices.sdiStatus,
    })
    .from(invoices)
    .where(eq(invoices.orderId, orderId))
    .orderBy(asc(invoices.issuedAt));

  const revenueNetCents = row.itemsNetCents - row.discountNetCents + row.shippingNetCents;
  const refundedNetCents = refundedNetOf(revenueNetCents, row.totalCents, row.refundedCents);
  const costOfGoodsCents = goodsCostApplies(row) ? items.reduce((sum, i) => sum + i.unitCostCents * i.quantity, 0) : 0;
  const supplierShippingCents = poRows.filter((p) => p.po.status !== "cancelled").reduce((sum, p) => sum + p.po.shippingCostCents, 0);
  const paymentFeeCents = paymentRows.reduce((sum, p) => sum + (p.feeCents ?? 0), 0);
  const marginCents = revenueNetCents - refundedNetCents - costOfGoodsCents - supplierShippingCents - paymentFeeCents;

  return {
    order,
    items,
    payments: paymentRows,
    refunds: refundRows,
    purchaseOrders: poRows.map((p) => ({ ...p.po, supplierName: p.supplierName })),
    shipments: shipmentRows,
    invoices: invoiceRows,
    margin: {
      revenueNetCents,
      refundedNetCents,
      costOfGoodsCents,
      supplierShippingCents,
      paymentFeeCents,
      marginCents,
      marginBp: revenueNetCents > 0 ? roundHalfUp((marginCents * 10000) / revenueNetCents) : 0,
    },
    allowedTransitions: ORDER_TRANSITIONS[row.status],
  };
}

/** Interne Notiz setzen (leer/null entfernt sie). */
export async function setInternalNote(orderId: string, note: string | null): Promise<void> {
  const parsed = z.object({ orderId: z.uuid(), note: z.string().trim().max(5000).nullable() }).safeParse({ orderId, note });
  if (!parsed.success) throw validationError(parsed.error);
  const db = await getDb();
  const rows = await db
    .update(orders)
    .set({ internalNote: parsed.data.note ? parsed.data.note : null, updatedAt: new Date() })
    .where(eq(orders.id, parsed.data.orderId))
    .returning({ id: orders.id });
  if (rows.length === 0) throw new DomainError("order_not_found", "Bestellung nicht gefunden", { orderId });
}

/* ------------------------------------------------------------------ */
/* Kennzahlen                                                          */
/* ------------------------------------------------------------------ */

export type DashboardStats = {
  from: Date;
  to: Date;
  /** Brutto-Umsatz der im Zeitraum bezahlten Bestellungen. */
  revenueGrossCents: number;
  revenueNetCents: number;
  orderCount: number;
  /** Durchschnittsbon brutto. */
  averageOrderCents: number;
  refundedCents: number;
  /** Erstattungen im Verhaeltnis zum Brutto-Umsatz, in Basispunkten. */
  refundRateBp: number;
  costOfGoodsCents: number;
  paymentFeeCents: number;
  /** Netto-Erloes - Erstattungen (netto) - Wareneinsatz - Zahlungsgebuehren. */
  marginCents: number;
  marginBp: number;
  /** Aktuell offene Lieferantenbestellungen (pending, sent, confirmed, failed), unabhaengig vom Zeitraum. */
  openPurchaseOrders: number;
  /** Ein Eintrag je Kalendertag (Europe/Rome), auch fuer Tage ohne Umsatz. */
  series: { date: string; orders: number; revenueGrossCents: number }[];
};

const MAX_RANGE_DAYS = 1100;
const DAY_MS = 86_400_000;

/** Kennzahlen fuer bezahlte Bestellungen mit paidAt in [from, to). */
export async function getDashboardStats(range: { from: Date; to: Date }): Promise<DashboardStats> {
  const parsed = z.object({ from: z.date(), to: z.date() }).safeParse(range);
  if (!parsed.success) throw validationError(parsed.error);
  const { from, to } = parsed.data;
  if (to.getTime() <= from.getTime() || to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    throw new DomainError("validation_failed", "Ungueltiger Zeitraum", { field: "range" });
  }

  const db = await getDb();
  const inRange = and(isNotNull(orders.paidAt), gte(orders.paidAt, from), lt(orders.paidAt, to));
  const paid = await db
    .select({
      id: orders.id,
      status: orders.status,
      paidAt: orders.paidAt,
      shippedAt: orders.shippedAt,
      totalCents: orders.totalCents,
      refundedCents: orders.refundedCents,
      itemsNetCents: orders.itemsNetCents,
      discountNetCents: orders.discountNetCents,
      shippingNetCents: orders.shippingNetCents,
    })
    .from(orders)
    .where(inRange);
  const costs = await db
    .select({
      orderId: orderItems.orderId,
      cost: sql<number>`coalesce(sum(${orderItems.unitCostCents} * ${orderItems.quantity}), 0)`.mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(inRange)
    .groupBy(orderItems.orderId);
  const costByOrder = new Map(costs.map((c) => [c.orderId, c.cost]));
  const feeRow = (
    await db
      .select({ fees: sql<number>`coalesce(sum(${payments.feeCents}), 0)`.mapWith(Number) })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(inRange)
  )[0];
  const openPo = (
    await db
      .select({ n: count() })
      .from(purchaseOrders)
      .where(inArray(purchaseOrders.status, ["pending", "sent", "confirmed", "failed"]))
  )[0];

  const byDay = new Map<string, { orders: number; revenueGrossCents: number }>();
  let revenueGrossCents = 0;
  let revenueNetCents = 0;
  let refundedCents = 0;
  let refundedNetCents = 0;
  let costOfGoodsCents = 0;
  for (const o of paid) {
    const net = o.itemsNetCents - o.discountNetCents + o.shippingNetCents;
    revenueGrossCents += o.totalCents;
    revenueNetCents += net;
    refundedCents += o.refundedCents;
    refundedNetCents += refundedNetOf(net, o.totalCents, o.refundedCents);
    if (goodsCostApplies(o)) costOfGoodsCents += costByOrder.get(o.id) ?? 0;
    if (o.paidAt) {
      const day = businessDate(o.paidAt);
      const bucket = byDay.get(day) ?? { orders: 0, revenueGrossCents: 0 };
      bucket.orders += 1;
      bucket.revenueGrossCents += o.totalCents;
      byDay.set(day, bucket);
    }
  }

  // Lueckenlose Tagesreihe ueber den Zeitraum (Kalendertage am Unternehmenssitz).
  const series: DashboardStats["series"] = [];
  const lastDay = businessDate(new Date(to.getTime() - 1));
  for (let cursor = Date.parse(`${businessDate(from)}T00:00:00Z`); ; cursor += DAY_MS) {
    const day = new Date(cursor).toISOString().slice(0, 10);
    if (day > lastDay) break;
    series.push({ date: day, orders: byDay.get(day)?.orders ?? 0, revenueGrossCents: byDay.get(day)?.revenueGrossCents ?? 0 });
  }

  const orderCount = paid.length;
  const paymentFeeCents = feeRow?.fees ?? 0;
  const marginCents = revenueNetCents - refundedNetCents - costOfGoodsCents - paymentFeeCents;
  return {
    from,
    to,
    revenueGrossCents,
    revenueNetCents,
    orderCount,
    averageOrderCents: orderCount > 0 ? roundHalfUp(revenueGrossCents / orderCount) : 0,
    refundedCents,
    refundRateBp: revenueGrossCents > 0 ? roundHalfUp((refundedCents * 10000) / revenueGrossCents) : 0,
    costOfGoodsCents,
    paymentFeeCents,
    marginCents,
    marginBp: revenueNetCents > 0 ? roundHalfUp((marginCents * 10000) / revenueNetCents) : 0,
    openPurchaseOrders: openPo?.n ?? 0,
    series,
  };
}
