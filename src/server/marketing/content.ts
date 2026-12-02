import "server-only";
import { and, asc, count, desc, eq, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { campaigns, categoryTranslations, contentDrafts, products, productTranslations, variants } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { DomainError, type Paginated } from "@/server/contracts";
import { plainText } from "./feed";
import { CONTENT_TEXTS, fill } from "./texts";
import { shopUrl } from "./urls";

/**
 * Social-Media- und Video-Textvorlagen (content_drafts), regelbasiert aus echten Produktdaten
 * (Name, Beschreibung, Marke, Kategorie, Preis, Produktlink). Keine erfundenen Aussagen, Bewertungen oder Siegel.
 *
 * Es wird NICHTS automatisch veroeffentlicht und es gibt keine Verbindung zu TikTok, Facebook oder Instagram:
 * Der Betreiber kopiert den freigegebenen Text und veroeffentlicht ihn selbst ueber sein eigenes Konto;
 * "published_manually" vermerkt nur, dass das geschehen ist.
 */

export const CONTENT_PLATFORMS = ["instagram", "facebook", "tiktok"] as const;
export type ContentPlatform = (typeof CONTENT_PLATFORMS)[number];
export const CONTENT_STATUSES = ["draft", "approved", "published_manually"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

const MAX_SUMMARY = 220;
const MAX_TAGS = 5;

export type ContentProductData = {
  name: string;
  description: string;
  brand: string | null;
  categoryName: string | null;
  minPriceCents: number;
  multiplePrices: boolean;
  url: string;
};

/** Erster Satz bzw. die ersten Zeichen der Beschreibung. */
export function summarize(description: string, max = MAX_SUMMARY): string {
  const text = plainText(description).replace(/\s+/g, " ").trim();
  if (!text) return "";
  const sentence = /^(.{20,}?[.!?])(\s|$)/.exec(text)?.[1] ?? text;
  if (sentence.length <= max) return sentence;
  return `${sentence.slice(0, max - 1).trimEnd()}…`;
}

/** Hashtags nur aus Marke und Kategorie (keine erfundenen Trend-Tags). */
export function hashtags(data: Pick<ContentProductData, "brand" | "categoryName" | "name">): string[] {
  const words = [data.brand, data.categoryName].filter((w): w is string => Boolean(w && w.trim()));
  const tags = words
    .map((w) =>
      w
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .split(/[^A-Za-z0-9]+/)
        .filter(Boolean)
        .map((part, i) => (i === 0 ? part.toLowerCase() : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()))
        .join(""),
    )
    .filter((t) => t.length >= 2)
    .map((t) => `#${t}`);
  return [...new Set(tags)].slice(0, MAX_TAGS);
}

export type GeneratedDraft = { kind: "social" | "video_script"; platform: ContentPlatform; title: string; body: string };

/** Erzeugt den Vorlagentext (rein, ohne Datenbank). */
export function renderDraft(platform: ContentPlatform, locale: Locale, data: ContentProductData): GeneratedDraft {
  const t = CONTENT_TEXTS[locale];
  const price = formatMoney(data.minPriceCents, locale);
  const priceLine = fill(data.multiplePrices ? t.priceFrom : t.price, { price });
  const summary = summarize(data.description);
  const tags = hashtags(data).join(" ");
  const brandLine = data.brand ? fill(t.brand, { brand: data.brand }) : null;

  if (platform === "tiktok") {
    const lines = [
      `${t.hookLabel}: ${fill(t.hook, { name: data.name })}`,
      `${t.sceneLabel} 1: ${fill(t.scene1, { name: data.name })}`,
      ...(summary ? [`${t.sceneLabel} 2: ${fill(t.scene2, { benefit: summary })}`] : []),
      `${t.sceneLabel} ${summary ? 3 : 2}: ${fill(t.scene3, { price })}`,
      `${t.ctaLabel}: ${t.cta}`,
      "",
      `${t.captionLabel}: ${[data.name, tags].filter(Boolean).join(" ")}`,
    ];
    return { kind: "video_script", platform, title: `TikTok – ${data.name}`, body: lines.join("\n") };
  }
  if (platform === "instagram") {
    const lines = [data.name, ...(summary ? ["", summary] : []), "", ...(brandLine ? [brandLine] : []), priceLine, t.linkInBio, ...(tags ? ["", tags] : [])];
    return { kind: "social", platform, title: `Instagram – ${data.name}`, body: lines.join("\n") };
  }
  const lines = [data.name, ...(summary ? ["", summary] : []), "", ...(brandLine ? [brandLine] : []), priceLine, `${t.shopNow} ${data.url}`, ...(tags ? ["", tags] : [])];
  return { kind: "social", platform: "facebook", title: `Facebook – ${data.name}`, body: lines.join("\n") };
}

/** Echte Produktdaten fuer die Vorlage. Nur veroeffentlichte Produkte mit Uebersetzung und aktiver Variante. */
export async function loadContentProductData(productId: string, locale: Locale): Promise<ContentProductData> {
  const parsed = z.uuid().safeParse(productId);
  if (!parsed.success) throw new DomainError("product_not_found", "Produkt nicht gefunden.");
  const db = await getDb();
  const [product] = await db.select().from(products).where(eq(products.id, parsed.data)).limit(1);
  if (!product) throw new DomainError("product_not_found", "Produkt nicht gefunden.");
  if (product.status !== "active") throw new DomainError("invalid_input", "Vorlagen nur fuer veroeffentlichte Produkte.", { reason: "not_published" });
  const [translation] = await db
    .select()
    .from(productTranslations)
    .where(and(eq(productTranslations.productId, product.id), eq(productTranslations.locale, locale)))
    .limit(1);
  if (!translation) throw new DomainError("invalid_input", "Keine Uebersetzung in dieser Sprache.", { reason: "missing_translation" });
  const prices = await db
    .select({ priceCents: variants.priceCents })
    .from(variants)
    .where(and(eq(variants.productId, product.id), eq(variants.active, true)))
    .orderBy(asc(variants.priceCents));
  const first = prices[0];
  if (!first || first.priceCents <= 0) throw new DomainError("invalid_input", "Keine aktive Variante mit Preis.", { reason: "no_price" });
  const [category] = product.categoryId
    ? await db
        .select({ name: categoryTranslations.name })
        .from(categoryTranslations)
        .where(and(eq(categoryTranslations.categoryId, product.categoryId), eq(categoryTranslations.locale, locale)))
        .limit(1)
    : [];
  return {
    name: translation.name,
    description: translation.description,
    brand: product.brand?.trim() || null,
    categoryName: category?.name ?? null,
    minPriceCents: first.priceCents,
    multiplePrices: new Set(prices.map((p) => p.priceCents)).size > 1,
    url: shopUrl(locale, SHOP_ROUTES.product(product.slug)),
  };
}

export const generateDraftsSchema = z.object({
  productId: z.uuid(),
  locale: z.enum(SUPPORTED_LOCALES),
  platforms: z.array(z.enum(CONTENT_PLATFORMS)).min(1).max(CONTENT_PLATFORMS.length),
  campaignId: z.uuid().nullable(),
});

/** Legt je Plattform einen Entwurf an. */
export async function generateContentDrafts(input: z.infer<typeof generateDraftsSchema>, actorId: string | null): Promise<string[]> {
  const data = generateDraftsSchema.parse(input);
  const db = await getDb();
  if (data.campaignId) {
    const [campaign] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, data.campaignId)).limit(1);
    if (!campaign) throw new DomainError("campaign_not_found", "Kampagne nicht gefunden.");
  }
  const product = await loadContentProductData(data.productId, data.locale);
  const ids: string[] = [];
  for (const platform of [...new Set(data.platforms)]) {
    const draft = renderDraft(platform, data.locale, product);
    const [row] = await db
      .insert(contentDrafts)
      .values({
        kind: draft.kind,
        platform: draft.platform,
        productId: data.productId,
        campaignId: data.campaignId,
        locale: data.locale,
        title: draft.title,
        body: draft.body,
        createdBy: actorId,
      })
      .returning({ id: contentDrafts.id });
    if (row) ids.push(row.id);
  }
  return ids;
}

export type ContentDraftView = typeof contentDrafts.$inferSelect;

export async function getContentDraft(id: string): Promise<ContentDraftView> {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new DomainError("content_draft_not_found", "Vorlage nicht gefunden.");
  const db = await getDb();
  const [row] = await db.select().from(contentDrafts).where(eq(contentDrafts.id, parsed.data)).limit(1);
  if (!row) throw new DomainError("content_draft_not_found", "Vorlage nicht gefunden.");
  return row;
}

export const updateDraftSchema = z.object({
  title: z.string().trim().max(200).nullable(),
  body: z.string().trim().min(1).max(5000),
});

/** Text aendern; eine freigegebene Vorlage faellt dabei auf "Entwurf" zurueck (erneute Freigabe noetig). */
export async function updateContentDraft(id: string, input: z.infer<typeof updateDraftSchema>): Promise<ContentDraftView> {
  const current = await getContentDraft(id);
  const data = updateDraftSchema.parse(input);
  if (current.status === "published_manually") throw new DomainError("invalid_input", "Bereits veroeffentlichte Vorlagen werden nicht mehr geaendert.");
  const db = await getDb();
  const [row] = await db
    .update(contentDrafts)
    .set({ title: data.title, body: data.body, status: "draft", approvedBy: null, approvedAt: null, updatedAt: new Date() })
    .where(eq(contentDrafts.id, current.id))
    .returning();
  if (!row) throw new DomainError("content_draft_not_found", "Vorlage nicht gefunden.");
  return row;
}

export async function approveContentDraft(id: string, actorId: string): Promise<ContentDraftView> {
  const current = await getContentDraft(id);
  if (current.status !== "draft") throw new DomainError("invalid_input", "Nur Entwuerfe koennen freigegeben werden.");
  const db = await getDb();
  const now = new Date();
  const [row] = await db
    .update(contentDrafts)
    .set({ status: "approved", approvedBy: actorId, approvedAt: now, updatedAt: now })
    .where(eq(contentDrafts.id, current.id))
    .returning();
  if (!row) throw new DomainError("content_draft_not_found", "Vorlage nicht gefunden.");
  return row;
}

/** Vermerkt, dass der Betreiber den freigegebenen Text selbst veroeffentlicht hat (keine Veroeffentlichung durch den Shop). */
export async function markContentPublishedManually(id: string): Promise<ContentDraftView> {
  const current = await getContentDraft(id);
  if (current.status !== "approved") throw new DomainError("invalid_input", "Nur freigegebene Vorlagen koennen als veroeffentlicht vermerkt werden.");
  const db = await getDb();
  const now = new Date();
  const [row] = await db.update(contentDrafts).set({ status: "published_manually", publishedAt: now, updatedAt: now }).where(eq(contentDrafts.id, current.id)).returning();
  if (!row) throw new DomainError("content_draft_not_found", "Vorlage nicht gefunden.");
  return row;
}

export async function deleteContentDraft(id: string): Promise<void> {
  const current = await getContentDraft(id);
  const db = await getDb();
  await db.delete(contentDrafts).where(eq(contentDrafts.id, current.id));
}

export async function listContentDrafts(query: { status?: ContentStatus; page?: number; pageSize?: number } = {}): Promise<Paginated<ContentDraftView & { productName: string | null }>> {
  const status = z.enum(CONTENT_STATUSES).optional().parse(query.status);
  const page = Math.max(1, Math.trunc(query.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(query.pageSize ?? 20)));
  const db = await getDb();
  const where: SQL | undefined = status ? eq(contentDrafts.status, status) : undefined;
  const [total] = await db.select({ n: count() }).from(contentDrafts).where(where);
  const rows = await db
    .select({ draft: contentDrafts, productName: productTranslations.name })
    .from(contentDrafts)
    .leftJoin(productTranslations, and(eq(productTranslations.productId, contentDrafts.productId), eq(productTranslations.locale, contentDrafts.locale)))
    .where(where)
    .orderBy(desc(contentDrafts.createdAt), desc(contentDrafts.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: rows.map((r) => ({ ...r.draft, productName: r.productName })), total: total?.n ?? 0, page, pageSize };
}

/** Veroeffentlichte Produkte zur Auswahl (Name in der gewaehlten Sprache). */
export async function listProductOptions(locale: Locale): Promise<{ id: string; name: string }[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: products.id, name: productTranslations.name })
    .from(products)
    .innerJoin(productTranslations, and(eq(productTranslations.productId, products.id), eq(productTranslations.locale, locale)))
    .where(eq(products.status, "active"))
    .orderBy(asc(productTranslations.name))
    .limit(500);
  return rows;
}
