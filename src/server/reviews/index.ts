import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orderItems, orders, productReviews, productTranslations, products, users } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { DomainError, type Paginated, type PublicReview, type RatingSummary, type ReviewsModule } from "@/server/contracts";

/**
 * Bewertungen ausschliesslich aus verifizierten Kaeufen:
 * - Einreichen nur fuer eine eigene Bestellposition einer zugestellten (und nicht stornierten/voll erstatteten) Bestellung,
 * - hoechstens eine Bewertung je Bestellposition (Unique-Index),
 * - Status "pending" bis zur Moderation durch das Team, angezeigt werden nur "published".
 * Berechtigungen prueft die aufrufende Server Action (Modulregel).
 */

export const REVIEW_TITLE_MAX = 120;
export const REVIEW_BODY_MAX = 4000;
export const REVIEW_AUTHOR_MAX = 60;
export const REVIEW_NOTE_MAX = 1000;
const MAX_PAGE_SIZE = 50;

/** Bestellungen in diesem Status sind nie bewertbar (keine Ware behalten bzw. nie bezahlt). */
const EXCLUDED_ORDER_STATUSES = ["pending_payment", "cancelled", "refunded"] as const;

const uuid = z.uuid();
const localeSchema = z.enum(SUPPORTED_LOCALES);

/** Steuerzeichen entfernen, Leerraum glaetten; leere Texte werden null. */
function cleanText(max: number) {
  return z
    .string()
    .max(max * 2)
    .nullish()
    .transform((value) => {
      if (value === null || value === undefined) return null;
      const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
      return cleaned.length > 0 ? cleaned : null;
    })
    .pipe(z.string().max(max).nullable());
}

const submitSchema = z.object({
  orderItemId: uuid,
  userId: uuid,
  rating: z.number().int().min(1).max(5),
  title: cleanText(REVIEW_TITLE_MAX),
  body: cleanText(REVIEW_BODY_MAX),
  authorName: cleanText(REVIEW_AUTHOR_MAX).transform((value) => (value ? value.replace(/\s+/g, " ") : null)),
  locale: localeSchema,
});

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new DomainError("validation_failed", "Ungueltige Eingabe fuer Bewertung", {
    issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth++) {
    const e = current as { code?: unknown; cause?: unknown };
    if (e.code === "23505") return true;
    current = e.cause;
  }
  return false;
}

/** Bedingungen fuer eine bewertbare Position (Bestellung zugestellt, nicht ausgeschlossen, Produkt existiert). */
function reviewableConditions(userId: string): SQL[] {
  return [
    eq(orders.userId, userId),
    isNotNull(orders.deliveredAt),
    notInArray(orders.status, [...EXCLUDED_ORDER_STATUSES]),
    isNotNull(orderItems.productId),
  ];
}

/** Vertragsfelder plus productSlug (fuer den Bewertungslink SHOP_ROUTES.review(slug, orderItemId)). */
export type ReviewableItem = { orderItemId: string; orderNumber: string; productId: string; productSlug: string; productName: string; deliveredAt: Date | null };

export async function listReviewableItems(userId: string): Promise<ReviewableItem[]> {
  const id = uuid.safeParse(userId);
  if (!id.success) return [];
  const db = await getDb();
  const rows = await db
    .select({
      orderItemId: orderItems.id,
      orderNumber: orders.number,
      productId: products.id,
      productSlug: products.slug,
      productName: orderItems.name,
      deliveredAt: orders.deliveredAt,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(products, eq(products.id, orderItems.productId))
    .leftJoin(productReviews, eq(productReviews.orderItemId, orderItems.id))
    .where(and(...reviewableConditions(id.data), isNull(productReviews.id)))
    .orderBy(desc(orders.deliveredAt), asc(orderItems.position), asc(orderItems.id))
    .limit(200);
  return rows;
}

/** Eine bewertbare Position des Kunden (fuer die Bewertungsseite) oder null. */
export async function getReviewableItem(userId: string, orderItemId: string): Promise<ReviewableItem | null> {
  const user = uuid.safeParse(userId);
  const item = uuid.safeParse(orderItemId);
  if (!user.success || !item.success) return null;
  const db = await getDb();
  const row = (
    await db
      .select({
        orderItemId: orderItems.id,
        orderNumber: orders.number,
        productId: products.id,
        productSlug: products.slug,
        productName: orderItems.name,
        deliveredAt: orders.deliveredAt,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(products, eq(products.id, orderItems.productId))
      .leftJoin(productReviews, eq(productReviews.orderItemId, orderItems.id))
      .where(and(eq(orderItems.id, item.data), ...reviewableConditions(user.data), isNull(productReviews.id)))
      .limit(1)
  )[0];
  return row ?? null;
}

export async function submitReview(input: {
  orderItemId: string;
  userId: string;
  rating: number;
  title?: string | null;
  body?: string | null;
  authorName?: string | null;
  locale: Locale;
}): Promise<{ reviewId: string; status: "pending" | "published" }> {
  const data = parse(submitSchema, input);
  const db = await getDb();
  const owned = (
    await db
      .select({ productId: orderItems.productId, reviewId: productReviews.id })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(products, eq(products.id, orderItems.productId))
      .leftJoin(productReviews, eq(productReviews.orderItemId, orderItems.id))
      .where(and(eq(orderItems.id, data.orderItemId), ...reviewableConditions(data.userId)))
      .limit(1)
  )[0];
  if (!owned || !owned.productId) throw new DomainError("review_not_allowed", "Bestellposition ist nicht (oder noch nicht) bewertbar", { orderItemId: data.orderItemId });
  if (owned.reviewId) throw new DomainError("review_exists", "Diese Bestellposition wurde bereits bewertet", { orderItemId: data.orderItemId });

  try {
    const inserted = await db
      .insert(productReviews)
      .values({
        orderItemId: data.orderItemId,
        userId: data.userId,
        productId: owned.productId,
        rating: data.rating,
        title: data.title,
        body: data.body,
        authorName: data.authorName,
        locale: data.locale,
        status: "pending",
      })
      .returning({ id: productReviews.id });
    const reviewId = inserted[0]?.id;
    if (!reviewId) throw new Error("Bewertung konnte nicht gespeichert werden");
    return { reviewId, status: "pending" };
  } catch (error) {
    // Paralleles Absenden derselben Position: der Unique-Index entscheidet.
    if (isUniqueViolation(error)) throw new DomainError("review_exists", "Diese Bestellposition wurde bereits bewertet", { orderItemId: data.orderItemId });
    throw error;
  }
}

/** Durchschnitt auf zwei Nachkommastellen; ohne veroeffentlichte Bewertung null. */
function summaryOf(total: number, sum: number): RatingSummary {
  return total > 0 ? { average: Math.round((sum / total) * 100) / 100, count: total } : { average: null, count: 0 };
}

export async function getRatingSummaries(productIds: string[]): Promise<Record<string, RatingSummary>> {
  const ids = [...new Set((Array.isArray(productIds) ? productIds : []).filter((id) => uuid.safeParse(id).success))].slice(0, 500);
  const out: Record<string, RatingSummary> = {};
  for (const id of ids) out[id] = { average: null, count: 0 };
  if (ids.length === 0) return out;
  const db = await getDb();
  const rows = await db
    .select({
      productId: productReviews.productId,
      n: count(),
      sum: sql<number>`coalesce(sum(${productReviews.rating}), 0)`.mapWith(Number),
    })
    .from(productReviews)
    .where(and(inArray(productReviews.productId, ids), eq(productReviews.status, "published")))
    .groupBy(productReviews.productId);
  for (const row of rows) out[row.productId] = summaryOf(row.n, row.sum);
  return out;
}

export async function listPublishedReviews(
  productId: string,
  opts: { locale?: Locale; page?: number; pageSize?: number } = {},
): Promise<Paginated<PublicReview> & { summary: RatingSummary }> {
  const page = Math.min(Math.max(Math.trunc(opts.page ?? 1), 1), 10_000);
  const pageSize = Math.min(Math.max(Math.trunc(opts.pageSize ?? 10), 1), MAX_PAGE_SIZE);
  const empty = { items: [], total: 0, page, pageSize, summary: { average: null, count: 0 } };
  const id = uuid.safeParse(productId);
  if (!id.success) return empty;
  const locale = opts.locale ? localeSchema.safeParse(opts.locale) : null;

  const summary = (await getRatingSummaries([id.data]))[id.data] ?? { average: null, count: 0 };
  if (summary.count === 0) return { ...empty, summary };

  const db = await getDb();
  const where = and(eq(productReviews.productId, id.data), eq(productReviews.status, "published"));
  const rows = await db
    .select({
      id: productReviews.id,
      rating: productReviews.rating,
      title: productReviews.title,
      body: productReviews.body,
      authorName: productReviews.authorName,
      locale: productReviews.locale,
      createdAt: productReviews.createdAt,
    })
    .from(productReviews)
    .where(where)
    // Bewertungen in der Sprache des Besuchers zuerst, dann die uebrigen; jeweils neueste zuerst.
    .orderBy(...(locale?.success ? [desc(sql`(${productReviews.locale} = ${locale.data})`)] : []), desc(productReviews.createdAt), asc(productReviews.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    items: rows.map((r) => ({ ...r, verifiedPurchase: true as const })),
    total: summary.count,
    page,
    pageSize,
    summary,
  };
}

const moderateSchema = z.object({
  reviewId: uuid,
  decision: z.enum(["published", "rejected"]),
  actorId: uuid,
  note: cleanText(REVIEW_NOTE_MAX),
});

export async function moderateReview(reviewId: string, decision: "published" | "rejected", actorId: string, note?: string | null): Promise<void> {
  const data = parse(moderateSchema, { reviewId, decision, actorId, note });
  const db = await getDb();
  const now = new Date();
  const updated = await db
    .update(productReviews)
    .set({ status: data.decision, moderatedBy: data.actorId, moderatedAt: now, moderationNote: data.note, updatedAt: now })
    .where(eq(productReviews.id, data.reviewId))
    .returning({ id: productReviews.id });
  if (updated.length === 0) throw new DomainError("review_not_found", "Bewertung nicht gefunden", { reviewId: data.reviewId });
}

export type ReviewStatus = "pending" | "published" | "rejected";
export const REVIEW_STATUSES = ["pending", "published", "rejected"] as const satisfies readonly ReviewStatus[];

export type AdminReviewRow = {
  id: string;
  status: ReviewStatus;
  rating: number;
  title: string | null;
  body: string | null;
  authorName: string | null;
  locale: string;
  createdAt: Date;
  moderatedAt: Date | null;
  moderationNote: string | null;
  productId: string;
  productSlug: string;
  productName: string;
  orderNumber: string;
  customerEmail: string | null;
};

/** Moderationsliste der Verwaltung (neueste zuerst). Produktname in der Standardsprache bzw. aus der Bestellposition. */
export async function adminListReviews(query: { status?: ReviewStatus; page?: number; pageSize?: number } = {}): Promise<Paginated<AdminReviewRow>> {
  const page = Math.min(Math.max(Math.trunc(query.page ?? 1), 1), 10_000);
  const pageSize = Math.min(Math.max(Math.trunc(query.pageSize ?? 25), 1), 100);
  const status = query.status ? z.enum(REVIEW_STATUSES).safeParse(query.status) : null;
  const db = await getDb();
  const where = status?.success ? eq(productReviews.status, status.data) : undefined;
  const totalRows = await db.select({ n: count() }).from(productReviews).where(where);
  const total = totalRows[0]?.n ?? 0;
  if (total === 0) return { items: [], total, page, pageSize };
  const rows = await db
    .select({
      id: productReviews.id,
      status: productReviews.status,
      rating: productReviews.rating,
      title: productReviews.title,
      body: productReviews.body,
      authorName: productReviews.authorName,
      locale: productReviews.locale,
      createdAt: productReviews.createdAt,
      moderatedAt: productReviews.moderatedAt,
      moderationNote: productReviews.moderationNote,
      productId: products.id,
      productSlug: products.slug,
      itemName: orderItems.name,
      orderNumber: orders.number,
      customerEmail: users.email,
    })
    .from(productReviews)
    .innerJoin(products, eq(products.id, productReviews.productId))
    .innerJoin(orderItems, eq(orderItems.id, productReviews.orderItemId))
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(users, eq(users.id, productReviews.userId))
    .where(where)
    .orderBy(desc(productReviews.createdAt), asc(productReviews.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const names = rows.length
    ? await db
        .select({ productId: productTranslations.productId, locale: productTranslations.locale, name: productTranslations.name })
        .from(productTranslations)
        .where(
          inArray(
            productTranslations.productId,
            rows.map((r) => r.productId),
          ),
        )
    : [];
  return {
    items: rows.map(({ itemName, ...r }) => ({
      ...r,
      productName: names.find((n) => n.productId === r.productId && n.locale === "it")?.name ?? names.find((n) => n.productId === r.productId)?.name ?? itemName,
    })),
    total,
    page,
    pageSize,
  };
}

/** Anzahl offener Bewertungen (Hinweis in der Verwaltung). */
export async function countPendingReviews(): Promise<number> {
  const db = await getDb();
  return (await db.select({ n: count() }).from(productReviews).where(eq(productReviews.status, "pending")))[0]?.n ?? 0;
}

const _contract: ReviewsModule = { listReviewableItems, submitReview, listPublishedReviews, getRatingSummaries, moderateReview };
void _contract;
