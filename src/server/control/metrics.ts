import "server-only";
import { and, count, countDistinct, desc, eq, gte, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { ledgerEntries, orderItems, orders, payments, products, purchaseOrders, returnRequests, variants } from "@/db/schema";
import { netFromGross } from "@/lib/money";
import { DomainError } from "@/server/contracts";
import { addDaysToKey, businessDayKey, startOfBusinessDay, startOfBusinessMonth, startOfNextBusinessDay } from "./time";
import { parseControlInput } from "./validation";

/**
 * Kennzahlen fuer Dashboard und Statistik - ausschliesslich aus echten Daten (Bestellungen, Zahlungen,
 * Lieferantenbestellungen, Journal). Was nicht messbar ist (z. B. Conversion ohne Besucherdaten), wird als
 * nicht messbar ausgewiesen statt geschaetzt.
 *
 * Deckungsbeitrag einer Bestellung = Nettoerloes (Waren + Versand - Rabatt) - erstattet (netto)
 *   - Wareneinsatz (Einkaufspreis zum Bestellzeitpunkt) - Versandkosten des Lieferanten - Zahlungsgebuehren.
 */

const DAY_MS = 86_400_000;
const PAID_ORDER_STATUSES = ["paid", "processing", "shipped", "delivered", "refunded", "partially_refunded"] as const;

export type OrderEconomics = {
  orderId: string;
  day: string;
  grossCents: number;
  netCents: number;
  refundedNetCents: number;
  cogsCents: number;
  supplierShippingCents: number;
  feeCents: number;
  /** Zahlungsgebuehr noch nicht nachgeladen (Wert fehlt im Deckungsbeitrag). */
  feeMissing: boolean;
  contributionCents: number;
};

/** Wirtschaftliche Kennzahlen je bezahlter Bestellung mit paidAt in [from, to). */
export async function loadOrderEconomics(from: Date, to: Date): Promise<OrderEconomics[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: orders.id,
      day: sql<string>`to_char(${orders.paidAt} at time zone 'Europe/Rome', 'YYYY-MM-DD')`,
      total: orders.totalCents,
      tax: orders.taxCents,
      itemsNet: orders.itemsNetCents,
      shippingNet: orders.shippingNetCents,
      discountNet: orders.discountNetCents,
      refunded: orders.refundedCents,
    })
    .from(orders)
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, from), lt(orders.paidAt, to), inArray(orders.status, [...PAID_ORDER_STATUSES])));
  if (rows.length === 0) return [];
  const range = and(isNotNull(orders.paidAt), gte(orders.paidAt, from), lt(orders.paidAt, to));
  const cogs = await db
    .select({ orderId: orderItems.orderId, sum: sql<number>`coalesce(sum(${orderItems.unitCostCents} * ${orderItems.quantity}), 0)` })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(range)
    .groupBy(orderItems.orderId);
  const fees = await db
    .select({
      orderId: payments.orderId,
      sum: sql<number>`coalesce(sum(${payments.feeCents}), 0)`,
      missing: sql<number>`count(*) filter (where ${payments.feeCents} is null)`,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(and(range, inArray(payments.status, ["succeeded", "partially_refunded", "refunded"])))
    .groupBy(payments.orderId);
  const shipping = await db
    .select({ orderId: purchaseOrders.orderId, sum: sql<number>`coalesce(sum(${purchaseOrders.shippingCostCents}), 0)` })
    .from(purchaseOrders)
    .innerJoin(orders, eq(orders.id, purchaseOrders.orderId))
    .where(and(range, notInArray(purchaseOrders.status, ["cancelled"])))
    .groupBy(purchaseOrders.orderId);
  const cogsBy = new Map(cogs.map((c) => [c.orderId, Number(c.sum)]));
  const feeBy = new Map(fees.map((f) => [f.orderId, { sum: Number(f.sum), missing: Number(f.missing) > 0 }]));
  const shipBy = new Map(shipping.map((s) => [s.orderId, Number(s.sum)]));
  return rows.map((r) => {
    const net = r.itemsNet + r.shippingNet - r.discountNet;
    const refundedNet = r.total > 0 ? Math.round((r.refunded * (r.total - r.tax)) / r.total) : 0;
    const cogsCents = cogsBy.get(r.id) ?? 0;
    const fee = feeBy.get(r.id) ?? { sum: 0, missing: false };
    const supplierShippingCents = shipBy.get(r.id) ?? 0;
    return {
      orderId: r.id,
      day: r.day,
      grossCents: r.total,
      netCents: net,
      refundedNetCents: refundedNet,
      cogsCents,
      supplierShippingCents,
      feeCents: fee.sum,
      feeMissing: fee.missing,
      contributionCents: net - refundedNet - cogsCents - supplierShippingCents - fee.sum,
    };
  });
}

export type PeriodTotals = {
  orders: number;
  revenueGrossCents: number;
  revenueNetCents: number;
  refundedNetCents: number;
  contributionCents: number;
  /** Bestellungen, deren Zahlungsgebuehr noch fehlt (Deckungsbeitrag damit vorlaeufig zu hoch). */
  ordersWithoutFee: number;
};

export function totalsOf(rows: OrderEconomics[]): PeriodTotals {
  return rows.reduce<PeriodTotals>(
    (t, r) => ({
      orders: t.orders + 1,
      revenueGrossCents: t.revenueGrossCents + r.grossCents,
      revenueNetCents: t.revenueNetCents + r.netCents,
      refundedNetCents: t.refundedNetCents + r.refundedNetCents,
      contributionCents: t.contributionCents + r.contributionCents,
      ordersWithoutFee: t.ordersWithoutFee + (r.feeMissing ? 1 : 0),
    }),
    { orders: 0, revenueGrossCents: 0, revenueNetCents: 0, refundedNetCents: 0, contributionCents: 0, ordersWithoutFee: 0 },
  );
}

/* ------------------------------------------------------------------ */
/* Zeitreihen                                                          */
/* ------------------------------------------------------------------ */

export const GRANULARITIES = ["day", "week", "month", "year"] as const;
export type Granularity = (typeof GRANULARITIES)[number];

/** ISO-Kalenderwoche eines Tages "YYYY-MM-DD" als "YYYY-Www". */
export function isoWeekKey(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function bucketKey(dayKey: string, granularity: Granularity): string {
  switch (granularity) {
    case "day":
      return dayKey;
    case "week":
      return isoWeekKey(dayKey);
    case "month":
      return dayKey.slice(0, 7);
    case "year":
      return dayKey.slice(0, 4);
  }
}

export type SeriesPoint = PeriodTotals & { key: string };

/** Alle Buckets zwischen zwei Kalendertagen (inklusive), auch ohne Umsatz. */
export function bucketKeys(fromDay: string, toDay: string, granularity: Granularity): string[] {
  const keys: string[] = [];
  let cursor = fromDay;
  for (let i = 0; i < 4000 && cursor <= toDay; i++) {
    const key = bucketKey(cursor, granularity);
    if (keys[keys.length - 1] !== key) keys.push(key);
    cursor = addDaysToKey(cursor, 1);
  }
  return keys;
}

export function buildSeries(rows: OrderEconomics[], fromDay: string, toDay: string, granularity: Granularity): SeriesPoint[] {
  const grouped = new Map<string, OrderEconomics[]>();
  for (const r of rows) {
    const key = bucketKey(r.day, granularity);
    const list = grouped.get(key) ?? [];
    list.push(r);
    grouped.set(key, list);
  }
  return bucketKeys(fromDay, toDay, granularity).map((key) => ({ key, ...totalsOf(grouped.get(key) ?? []) }));
}

const seriesSchema = z.object({
  granularity: z.enum(GRANULARITIES),
  from: z.date(),
  to: z.date(),
});

/** Umsatz und Deckungsbeitrag je Tag/Woche/Monat/Jahr fuer [from, to). Hoechstens ca. 10 Jahre. */
export async function getSalesSeries(input: { granularity: Granularity; from: Date; to: Date }): Promise<{ points: SeriesPoint[]; totals: PeriodTotals }> {
  const v = parseControlInput(seriesSchema, input);
  if (v.to.getTime() <= v.from.getTime() || v.to.getTime() - v.from.getTime() > 3700 * DAY_MS) {
    throw new DomainError("validation_error", "Ungueltiger Zeitraum", { field: "range" });
  }
  const rows = await loadOrderEconomics(v.from, v.to);
  const fromDay = businessDayKey(v.from);
  const toDay = businessDayKey(new Date(v.to.getTime() - 1));
  return { points: buildSeries(rows, fromDay, toDay, v.granularity), totals: totalsOf(rows) };
}

/* ------------------------------------------------------------------ */
/* Produkte                                                            */
/* ------------------------------------------------------------------ */

export type ProductPerformance = {
  productId: string | null;
  name: string;
  units: number;
  orders: number;
  revenueNetCents: number;
  cogsCents: number;
  /** Rohertrag = Nettoerloes - Wareneinsatz (ohne Gebuehren/Versand, die nicht je Position anfallen). */
  grossProfitCents: number;
  /** In Basispunkten vom Nettoerloes; null bei Erloes 0. */
  marginBp: number | null;
};

export async function getProductPerformance(input: { from: Date; to: Date; limit?: number }): Promise<ProductPerformance[]> {
  const v = parseControlInput(z.object({ from: z.date(), to: z.date(), limit: z.number().int().min(1).max(500).default(50) }), input);
  const db = await getDb();
  const rows = await db
    .select({
      productId: orderItems.productId,
      name: sql<string>`max(${orderItems.name})`,
      units: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`,
      orders: countDistinct(orderItems.orderId),
      net: sql<number>`coalesce(sum(${orderItems.netCents}), 0)`,
      cogs: sql<number>`coalesce(sum(${orderItems.unitCostCents} * ${orderItems.quantity}), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, v.from), lt(orders.paidAt, v.to), inArray(orders.status, [...PAID_ORDER_STATUSES])))
    .groupBy(orderItems.productId);
  return rows
    .map((r) => {
      const net = Number(r.net);
      const cogs = Number(r.cogs);
      return {
        productId: r.productId,
        name: r.name,
        units: Number(r.units),
        orders: Number(r.orders),
        revenueNetCents: net,
        cogsCents: cogs,
        grossProfitCents: net - cogs,
        marginBp: net !== 0 ? Math.round(((net - cogs) * 10_000) / net) : null,
      };
    })
    .sort((a, b) => b.grossProfitCents - a.grossProfitCents)
    .slice(0, v.limit);
}

export type UnprofitableVariant = { productId: string; productName: string; variantId: string; sku: string; priceCents: number; netPriceCents: number; costCents: number };

/**
 * Aktive Varianten, deren Nettopreis (bei Bruttopreisen: Inlandssatz) den Einkaufspreis nicht deckt.
 * vatRateBp: Umsatzsteuersatz fuer die Rueckrechnung; 0 bei forfettario bzw. Nettopreisen.
 */
export async function listUnprofitableVariants(vatRateBp: number, limit = 20): Promise<UnprofitableVariant[]> {
  const db = await getDb();
  const rows = await db
    .select({
      productId: products.id,
      productName: sql<string>`coalesce((select pt.name from product_translations pt where pt.product_id = ${products.id} order by pt.locale = 'it' desc, pt.locale limit 1), ${products.slug})`,
      variantId: variants.id,
      sku: variants.sku,
      priceCents: variants.priceCents,
      costCents: variants.costCents,
    })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(products.status, "active"), eq(variants.active, true), sql`${variants.costCents} > 0`))
    .limit(5000);
  return rows
    .map((r) => ({ ...r, netPriceCents: vatRateBp > 0 ? netFromGross(r.priceCents, vatRateBp) : r.priceCents }))
    .filter((r) => r.netPriceCents <= r.costCents)
    .sort((a, b) => a.netPriceCents - a.costCents - (b.netPriceCents - b.costCents))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export type DashboardMetrics = {
  asOf: Date;
  today: PeriodTotals;
  month: PeriodTotals & {
    /** Betriebsergebnis laut Journal (netto, ohne Auszahlungen/Steuerzahlungen); null = keine Buchungen im Monat. */
    operatingResultCents: number | null;
    supplierCostsCents: number;
  };
  /** Kunden (E-Mail) mit mindestens einer bezahlten Bestellung in den letzten 30 Tagen. */
  activeCustomers30d: number;
  /** Heute angelegte Bestellungen (alle Status, auch noch nicht bezahlt). */
  ordersCreatedToday: number;
  deliveries: {
    /** Bezahlt, aber noch nicht vollstaendig versendet. */
    openOrders: number;
    /** Lieferantenbestellungen uebermittelt/bestaetigt, ohne Sendung. */
    awaitingShipment: number;
    shippedThisMonth: number;
    deliveredThisMonth: number;
  };
  activeProducts: number;
  returns: { requests90d: number; paidOrders90d: number; rateBp: number | null };
  series30d: SeriesPoint[];
  topProducts: ProductPerformance[];
  lossProducts: ProductPerformance[];
};

export async function getDashboardMetrics(now: Date = new Date()): Promise<DashboardMetrics> {
  const db = await getDb();
  const dayStart = startOfBusinessDay(now);
  const dayEnd = startOfNextBusinessDay(now);
  const monthStart = startOfBusinessMonth(now);
  const seriesStart = new Date(dayStart.getTime() - 29 * DAY_MS);
  const seriesStartDay = startOfBusinessDay(new Date(seriesStart.getTime() + 12 * 3_600_000));

  const economics = await loadOrderEconomics(seriesStartDay < monthStart ? seriesStartDay : monthStart, dayEnd);
  const todayKey = businessDayKey(now);
  const monthKey = todayKey.slice(0, 7);
  const today = totalsOf(economics.filter((e) => e.day === todayKey));
  const monthTotals = totalsOf(economics.filter((e) => e.day.startsWith(monthKey)));
  const fromDay = businessDayKey(seriesStartDay);
  const series30d = buildSeries(
    economics.filter((e) => e.day >= fromDay),
    fromDay,
    todayKey,
    "day",
  );

  const monthStartKey = businessDayKey(monthStart);
  const [ledger] = await db
    .select({
      n: count(),
      result: sql<number>`coalesce(sum(${ledgerEntries.amountCents} - ${ledgerEntries.vatCents}), 0)`,
    })
    .from(ledgerEntries)
    .where(
      and(
        gte(ledgerEntries.date, monthStartKey),
        sql`${ledgerEntries.date} <= ${todayKey}`,
        notInArray(ledgerEntries.type, ["payout", "tax_payment"]),
      ),
    );
  const [poCosts] = await db
    .select({ sum: sql<number>`coalesce(sum(${purchaseOrders.costCents} + ${purchaseOrders.shippingCostCents}), 0)` })
    .from(purchaseOrders)
    .where(and(inArray(purchaseOrders.status, ["sent", "confirmed", "shipped", "delivered"]), gte(purchaseOrders.sentAt, monthStart), lt(purchaseOrders.sentAt, dayEnd)));

  const [customers] = await db
    .select({ n: countDistinct(sql`lower(${orders.email})`) })
    .from(orders)
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, new Date(now.getTime() - 30 * DAY_MS)), inArray(orders.status, [...PAID_ORDER_STATUSES])));
  const [created] = await db.select({ n: count() }).from(orders).where(and(gte(orders.createdAt, dayStart), lt(orders.createdAt, dayEnd)));
  const [openOrders] = await db.select({ n: count() }).from(orders).where(inArray(orders.status, ["paid", "processing"]));
  const [awaiting] = await db
    .select({ n: count() })
    .from(purchaseOrders)
    .where(and(inArray(purchaseOrders.status, ["sent", "confirmed"])));
  const [shipped] = await db.select({ n: count() }).from(orders).where(and(gte(orders.shippedAt, monthStart), lt(orders.shippedAt, dayEnd)));
  const [delivered] = await db.select({ n: count() }).from(orders).where(and(gte(orders.deliveredAt, monthStart), lt(orders.deliveredAt, dayEnd)));
  const [active] = await db.select({ n: count() }).from(products).where(eq(products.status, "active"));

  const ninetyAgo = new Date(now.getTime() - 90 * DAY_MS);
  const [returnsRow] = await db.select({ n: count() }).from(returnRequests).where(and(gte(returnRequests.createdAt, ninetyAgo), eq(returnRequests.kind, "return")));
  const [paid90] = await db
    .select({ n: count() })
    .from(orders)
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, ninetyAgo), inArray(orders.status, [...PAID_ORDER_STATUSES])));
  const requests90d = Number(returnsRow?.n ?? 0);
  const paidOrders90d = Number(paid90?.n ?? 0);

  const performance = await getProductPerformance({ from: new Date(now.getTime() - 30 * DAY_MS), to: dayEnd, limit: 500 });

  return {
    asOf: now,
    today,
    month: {
      ...monthTotals,
      operatingResultCents: Number(ledger?.n ?? 0) > 0 ? Number(ledger?.result ?? 0) : null,
      supplierCostsCents: Number(poCosts?.sum ?? 0),
    },
    activeCustomers30d: Number(customers?.n ?? 0),
    ordersCreatedToday: Number(created?.n ?? 0),
    deliveries: {
      openOrders: Number(openOrders?.n ?? 0),
      awaitingShipment: Number(awaiting?.n ?? 0),
      shippedThisMonth: Number(shipped?.n ?? 0),
      deliveredThisMonth: Number(delivered?.n ?? 0),
    },
    activeProducts: Number(active?.n ?? 0),
    returns: { requests90d, paidOrders90d, rateBp: paidOrders90d > 0 ? Math.round((requests90d * 10_000) / paidOrders90d) : null },
    series30d,
    topProducts: performance.filter((p) => p.grossProfitCents > 0).slice(0, 5),
    lossProducts: performance
      .filter((p) => p.grossProfitCents <= 0)
      .sort((a, b) => a.grossProfitCents - b.grossProfitCents)
      .slice(0, 5),
  };
}

/** Bezahlte Bestellungen im Zeitraum (fuer die Statistik-Uebersicht). */
export async function countPaidOrders(from: Date, to: Date): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: count() })
    .from(orders)
    .where(and(isNotNull(orders.paidAt), gte(orders.paidAt, from), lt(orders.paidAt, to), inArray(orders.status, [...PAID_ORDER_STATUSES])));
  return Number(row?.n ?? 0);
}

/** Juengste Bestellungen (Dashboard-Liste "neue Bestellungen"). */
export async function listRecentPaidOrders(limit = 5): Promise<{ id: string; number: string; totalCents: number; paidAt: Date | null; status: string }[]> {
  const db = await getDb();
  return db
    .select({ id: orders.id, number: orders.number, totalCents: orders.totalCents, paidAt: orders.paidAt, status: orders.status })
    .from(orders)
    .where(isNotNull(orders.paidAt))
    .orderBy(desc(orders.paidAt))
    .limit(Math.min(Math.max(limit, 1), 50));
}
