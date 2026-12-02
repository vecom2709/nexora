import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { campaigns, discountCodes, orderItems, orders } from "@/db/schema";
import { DomainError, type CampaignView, type MarketingModule } from "@/server/contracts";

/**
 * Kampagnen: Planung (Kanal, Zeitraum, Rabattcode, Budget als reiner Planwert) und Auswertung aus echten
 * Bestellungen mit dem Rabattcode der Kampagne. Es werden keine Ausgaben ausgeloest und keine Anzeigen geschaltet.
 */

export const CAMPAIGN_CHANNELS = ["email", "google", "meta", "tiktok", "pinterest", "other"] as const;
export const CAMPAIGN_STATUSES = ["draft", "scheduled", "active", "ended"] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** Bestellstatus, die als Verkauf zaehlen (bezahlt, auch teil-/voll erstattet – Erstattungen werden abgezogen). */
const SOLD_STATUSES = ["paid", "processing", "shipped", "delivered", "refunded", "partially_refunded"] as const;

export const campaignInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    channel: z.enum(CAMPAIGN_CHANNELS),
    status: z.enum(CAMPAIGN_STATUSES),
    discountCodeId: z.uuid().nullable(),
    startsAt: z.date().nullable(),
    endsAt: z.date().nullable(),
    budgetCents: z.number().int().min(0).max(100_000_000).nullable(),
    notes: z.string().trim().max(2000).nullable(),
  })
  .refine((v) => !v.startsAt || !v.endsAt || v.endsAt.getTime() >= v.startsAt.getTime(), { path: ["endsAt"], message: "end_before_start" });
export type CampaignInput = z.infer<typeof campaignInputSchema>;

export type CampaignDetail = CampaignView & { discountCodeId: string | null; createdAt: Date; updatedAt: Date };

function toView(row: typeof campaigns.$inferSelect, code: string | null): CampaignDetail {
  return {
    id: row.id,
    name: row.name,
    channel: row.channel,
    status: row.status,
    discountCode: code,
    discountCodeId: row.discountCodeId,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    budgetCents: row.budgetCents,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const listCampaigns: MarketingModule["listCampaigns"] = async (query) => {
  const status = z.enum(CAMPAIGN_STATUSES).optional().parse(query?.status);
  const db = await getDb();
  const rows = await db
    .select({ campaign: campaigns, code: discountCodes.code })
    .from(campaigns)
    .leftJoin(discountCodes, eq(discountCodes.id, campaigns.discountCodeId))
    .where(status ? eq(campaigns.status, status) : undefined)
    .orderBy(desc(campaigns.createdAt), desc(campaigns.id));
  return rows.map(
    (row): CampaignView => ({
      id: row.campaign.id,
      name: row.campaign.name,
      channel: row.campaign.channel,
      status: row.campaign.status,
      discountCode: row.code,
      startsAt: row.campaign.startsAt,
      endsAt: row.campaign.endsAt,
      budgetCents: row.campaign.budgetCents,
      notes: row.campaign.notes,
    }),
  );
};

export async function getCampaign(id: string): Promise<CampaignDetail> {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new DomainError("campaign_not_found", "Kampagne nicht gefunden.");
  const db = await getDb();
  const [row] = await db
    .select({ campaign: campaigns, code: discountCodes.code })
    .from(campaigns)
    .leftJoin(discountCodes, eq(discountCodes.id, campaigns.discountCodeId))
    .where(eq(campaigns.id, parsed.data))
    .limit(1);
  if (!row) throw new DomainError("campaign_not_found", "Kampagne nicht gefunden.");
  return toView(row.campaign, row.code);
}

async function assertDiscountExists(discountCodeId: string | null): Promise<void> {
  if (!discountCodeId) return;
  const db = await getDb();
  const [row] = await db.select({ id: discountCodes.id }).from(discountCodes).where(eq(discountCodes.id, discountCodeId)).limit(1);
  if (!row) throw new DomainError("discount_not_found", "Rabattcode nicht gefunden.");
}

export async function createCampaign(input: CampaignInput, actorId: string | null): Promise<CampaignDetail> {
  const data = campaignInputSchema.parse(input);
  await assertDiscountExists(data.discountCodeId);
  const db = await getDb();
  const [row] = await db
    .insert(campaigns)
    .values({ ...data, createdBy: actorId })
    .returning({ id: campaigns.id });
  if (!row) throw new DomainError("internal", "Kampagne konnte nicht angelegt werden.");
  return getCampaign(row.id);
}

export async function updateCampaign(id: string, input: CampaignInput): Promise<CampaignDetail> {
  const current = await getCampaign(id);
  const data = campaignInputSchema.parse(input);
  await assertDiscountExists(data.discountCodeId);
  const db = await getDb();
  await db
    .update(campaigns)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(campaigns.id, current.id));
  return getCampaign(current.id);
}

/** Rabattcodes zur Auswahl im Kampagnenformular. */
export async function listDiscountCodeOptions(): Promise<{ id: string; code: string; active: boolean }[]> {
  const db = await getDb();
  return db.select({ id: discountCodes.id, code: discountCodes.code, active: discountCodes.active }).from(discountCodes).orderBy(asc(discountCodes.code));
}

/* ------------------------------------------------------------------ */
/* Auswertung                                                          */
/* ------------------------------------------------------------------ */

export type SalesFigures = {
  orders: number;
  /** Summe der Bestellwerte (brutto, wie bezahlt). */
  grossCents: number;
  refundedCents: number;
  /** Nettoerloes: Artikel + Versand - Rabatt (ohne USt). */
  netRevenueCents: number;
  /** Gewaehrter Rabatt (netto). */
  discountCents: number;
};

export type ProductPerformance = {
  productId: string | null;
  name: string;
  quantity: number;
  netCents: number;
  /** Einkaufskosten zum Bestellzeitpunkt (Summe unit_cost x Menge). */
  costCents: number;
  /** Rohertrag = Netto - Einkauf (ohne Gebuehren, Versand, Werbung). */
  grossProfitCents: number;
};

export type CampaignPerformance = {
  campaignId: string;
  discountCode: string | null;
  /** null, wenn der Kampagne kein Rabattcode zugeordnet ist (dann ist keine Zuordnung von Bestellungen moeglich). */
  sales: SalesFigures | null;
  products: ProductPerformance[];
  /** Planbudget (kein Ist-Wert). */
  budgetCents: number | null;
  unknown: string[];
};

function soldOrderConditions(code: string, from: Date | null, to: Date | null): SQL[] {
  const conditions: SQL[] = [
    sql`upper(${orders.discountCode}) = upper(${code})`,
    isNotNull(orders.paidAt),
    inArray(orders.status, [...SOLD_STATUSES]),
  ];
  if (from) conditions.push(gte(orders.paidAt, from));
  if (to) conditions.push(lte(orders.paidAt, to));
  return conditions;
}

async function salesFor(conditions: SQL[]): Promise<SalesFigures> {
  const db = await getDb();
  const [row] = await db
    .select({
      orders: sql<number>`count(*)::int`,
      gross: sql<number>`coalesce(sum(${orders.totalCents}), 0)::bigint`,
      refunded: sql<number>`coalesce(sum(${orders.refundedCents}), 0)::bigint`,
      net: sql<number>`coalesce(sum(${orders.itemsNetCents} + ${orders.shippingNetCents} - ${orders.discountNetCents}), 0)::bigint`,
      discount: sql<number>`coalesce(sum(${orders.discountNetCents}), 0)::bigint`,
    })
    .from(orders)
    .where(and(...conditions));
  return {
    orders: Number(row?.orders ?? 0),
    grossCents: Number(row?.gross ?? 0),
    refundedCents: Number(row?.refunded ?? 0),
    netRevenueCents: Number(row?.net ?? 0),
    discountCents: Number(row?.discount ?? 0),
  };
}

async function productsFor(conditions: SQL[], limit: number): Promise<ProductPerformance[]> {
  const db = await getDb();
  const rows = await db
    .select({
      productId: orderItems.productId,
      name: sql<string>`min(${orderItems.name})`,
      quantity: sql<number>`sum(${orderItems.quantity})::int`,
      net: sql<number>`sum(${orderItems.netCents})::bigint`,
      cost: sql<number>`sum(${orderItems.unitCostCents} * ${orderItems.quantity})::bigint`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(...conditions))
    .groupBy(orderItems.productId)
    .orderBy(sql`sum(${orderItems.netCents}) desc`)
    .limit(limit);
  return rows.map((row) => {
    const netCents = Number(row.net);
    const costCents = Number(row.cost);
    return { productId: row.productId, name: row.name, quantity: Number(row.quantity), netCents, costCents, grossProfitCents: netCents - costCents };
  });
}

/** Verkaeufe mit dem Rabattcode der Kampagne im Kampagnenzeitraum (bezahlte Bestellungen). */
export async function getCampaignPerformance(id: string): Promise<CampaignPerformance> {
  const campaign = await getCampaign(id);
  if (!campaign.discountCode) {
    return { campaignId: campaign.id, discountCode: null, sales: null, products: [], budgetCents: campaign.budgetCents, unknown: ["sales"] };
  }
  const conditions = soldOrderConditions(campaign.discountCode, campaign.startsAt, campaign.endsAt);
  const [sales, products] = await Promise.all([salesFor(conditions), productsFor(conditions, 20)]);
  return {
    campaignId: campaign.id,
    discountCode: campaign.discountCode,
    sales,
    products,
    budgetCents: campaign.budgetCents,
    unknown: campaign.budgetCents === null ? ["budget"] : [],
  };
}

export type DiscountCodePerformance = { code: string; campaignNames: string[] } & SalesFigures;

export type MarketingPerformance = {
  from: Date;
  to: Date;
  byCode: DiscountCodePerformance[];
  topProducts: ProductPerformance[];
};

/** Verkaeufe mit Rabattcode (alle Codes) in einem Zeitraum: je Code und meistverkaufte Produkte. */
export async function getMarketingPerformance(range: { from: Date; to: Date }): Promise<MarketingPerformance> {
  const db = await getDb();
  const base: SQL[] = [isNotNull(orders.discountCode), isNotNull(orders.paidAt), inArray(orders.status, [...SOLD_STATUSES]), gte(orders.paidAt, range.from), lte(orders.paidAt, range.to)];
  const rows = await db
    .select({
      code: sql<string>`upper(${orders.discountCode})`,
      orders: sql<number>`count(*)::int`,
      gross: sql<number>`sum(${orders.totalCents})::bigint`,
      refunded: sql<number>`sum(${orders.refundedCents})::bigint`,
      net: sql<number>`sum(${orders.itemsNetCents} + ${orders.shippingNetCents} - ${orders.discountNetCents})::bigint`,
      discount: sql<number>`sum(${orders.discountNetCents})::bigint`,
    })
    .from(orders)
    .where(and(...base))
    .groupBy(sql`upper(${orders.discountCode})`)
    .orderBy(sql`sum(${orders.totalCents}) desc`);
  const campaignRows = await db
    .select({ name: campaigns.name, code: discountCodes.code })
    .from(campaigns)
    .innerJoin(discountCodes, eq(discountCodes.id, campaigns.discountCodeId));
  const byCode = rows.map((row) => ({
    code: row.code,
    campaignNames: campaignRows.filter((c) => c.code.toUpperCase() === row.code).map((c) => c.name),
    orders: Number(row.orders),
    grossCents: Number(row.gross),
    refundedCents: Number(row.refunded),
    netRevenueCents: Number(row.net),
    discountCents: Number(row.discount),
  }));
  const topProducts = await productsFor(base, 10);
  return { from: range.from, to: range.to, byCode, topProducts };
}
