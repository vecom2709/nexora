import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { abandonedCartNotices, cartItems, carts, orders, productTranslations, users, variants } from "@/db/schema";
import { DEFAULT_LOCALE, type Locale } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import type { MarketingModule } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { findValidConsent } from "./consent";
import { sendMarketingMail } from "./mailer";
import { fill, MAIL_TEXTS } from "./texts";
import { signUnsubscribeToken } from "./tokens";
import { oneClickUnsubscribeUrl, shopUrl, unsubscribeUrl } from "./urls";

/**
 * Warenkorbabbruch-Erinnerungen (Job marketing.abandoned_cart).
 *
 * Regeln:
 * - nur wenn settings.marketing.abandonedCartEnabled,
 * - nur an Adressen mit gueltiger (bestaetigter, nicht widerrufener) Werbeeinwilligung – geprueft beim Versand,
 * - hoechstens 2 Stufen je Warenkorb: Stufe 1 nach abandonedCartDelayMinutes Inaktivitaet, Stufe 2 fruehestens
 *   24 h nach Stufe 1 (Eindeutigkeit ueber abandoned_cart_notices (cart_id, stage)),
 * - nie nach einer Bestellung: keine Erinnerung, wenn zum Warenkorb eine nicht stornierte Bestellung existiert
 *   oder die Adresse seit der letzten Warenkorbaenderung bezahlt hat,
 * - nur Warenkoerbe, die hoechstens 7 Tage alt sind; jede Mail enthaelt einen Abmeldelink.
 */

export const ABANDONED_CART_MAX_STAGE = 2;
export const STAGE_TWO_AFTER_HOURS = 24;
export const MAX_CART_AGE_DAYS = 7;
const BATCH_LIMIT = 200;
const HOUR = 60 * 60 * 1000;

function log(level: "info" | "error", msg: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}

/** Zeitpunkt als Parameter in rohem SQL (unabhaengig von der Date-Serialisierung des Treibers). */
function tsParam(date: Date) {
  return sql`${date.toISOString()}::timestamptz`;
}

type Candidate = { cartId: string; userId: string | null; lastActivity: Date };

async function findCandidates(now: Date, delayMinutes: number): Promise<Candidate[]> {
  const db = await getDb();
  const lastActivity = sql<Date>`greatest(${carts.updatedAt}, coalesce((select max(ci.created_at) from cart_items ci where ci.cart_id = ${carts.id}), ${carts.updatedAt}))`;
  const rows = await db
    .select({ cartId: carts.id, userId: carts.userId, lastActivity })
    .from(carts)
    .where(
      and(
        sql`exists (select 1 from cart_items ci where ci.cart_id = ${carts.id})`,
        sql`${lastActivity} <= ${tsParam(new Date(now.getTime() - delayMinutes * 60 * 1000))}`,
        sql`${lastActivity} >= ${tsParam(new Date(now.getTime() - MAX_CART_AGE_DAYS * 24 * HOUR))}`,
        // Warenkoerbe mit beiden Stufen sind fertig.
        sql`(select count(*) from abandoned_cart_notices n where n.cart_id = ${carts.id}) < ${ABANDONED_CART_MAX_STAGE}`,
      ),
    )
    .orderBy(asc(carts.updatedAt))
    .limit(BATCH_LIMIT);
  return rows.map((row) => ({ cartId: row.cartId, userId: row.userId, lastActivity: new Date(row.lastActivity) }));
}

/** E-Mail zum Warenkorb: Kundenkonto, sonst die Adresse einer (stornierten) Bestellung aus diesem Warenkorb. */
async function cartEmail(candidate: Candidate): Promise<string | null> {
  const db = await getDb();
  if (candidate.userId) {
    const [user] = await db.select({ email: users.email, deletedAt: users.deletedAt }).from(users).where(eq(users.id, candidate.userId)).limit(1);
    if (user && !user.deletedAt) return user.email;
  }
  const [order] = await db.select({ email: orders.email }).from(orders).where(eq(orders.cartId, candidate.cartId)).orderBy(desc(orders.createdAt)).limit(1);
  return order?.email ?? null;
}

/** true, wenn eine Erinnerung eine bereits erfolgte (oder laufende) Bestellung ignorieren wuerde. */
async function hasOrdered(candidate: Candidate, email: string): Promise<boolean> {
  const db = await getDb();
  const [forCart] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.cartId, candidate.cartId), sql`${orders.status} <> 'cancelled'`))
    .limit(1);
  if (forCart) return true;
  const [paidSince] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(sql`lower(${orders.email}) = ${email.toLowerCase()}`, sql`${orders.paidAt} >= ${tsParam(candidate.lastActivity)}`))
    .limit(1);
  return Boolean(paidSince);
}

async function nextStage(cartId: string, now: Date): Promise<number | null> {
  const db = await getDb();
  const sent = await db.select({ stage: abandonedCartNotices.stage, sentAt: abandonedCartNotices.sentAt }).from(abandonedCartNotices).where(eq(abandonedCartNotices.cartId, cartId));
  if (sent.length === 0) return 1;
  if (sent.length >= ABANDONED_CART_MAX_STAGE) return null;
  const first = sent.find((n) => n.stage === 1);
  if (!first) return 1;
  return now.getTime() - first.sentAt.getTime() >= STAGE_TWO_AFTER_HOURS * HOUR ? 2 : null;
}

async function cartLines(cartId: string, locale: Locale): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({
      quantity: cartItems.quantity,
      variantTitle: variants.title,
      priceCents: variants.priceCents,
      productId: variants.productId,
    })
    .from(cartItems)
    .innerJoin(variants, eq(variants.id, cartItems.variantId))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(asc(cartItems.createdAt));
  if (rows.length === 0) return [];
  const productIds = [...new Set(rows.map((r) => r.productId))];
  const names = await db
    .select({ productId: productTranslations.productId, locale: productTranslations.locale, name: productTranslations.name })
    .from(productTranslations)
    .where(and(inArray(productTranslations.productId, productIds), inArray(productTranslations.locale, [...new Set([locale, DEFAULT_LOCALE])])));
  const nameOf = (productId: string) =>
    names.find((n) => n.productId === productId && n.locale === locale)?.name ?? names.find((n) => n.productId === productId)?.name ?? null;
  return rows.flatMap((row) => {
    const name = nameOf(row.productId);
    if (!name) return [];
    const title = row.variantTitle ? `${name} – ${row.variantTitle}` : name;
    return [`${row.quantity} × ${title} (${formatMoney(row.priceCents, locale)})`];
  });
}

export const runAbandonedCart: MarketingModule["runAbandonedCart"] = async (now = new Date()) => {
  const settings = await getSettings();
  if (!settings.marketing.abandonedCartEnabled) return { sent: 0, skipped: 0 };
  const db = await getDb();
  let sent = 0;
  let skipped = 0;

  for (const candidate of await findCandidates(now, settings.marketing.abandonedCartDelayMinutes)) {
    const stage = await nextStage(candidate.cartId, now);
    if (stage === null) continue; // Stufe 2 noch nicht faellig.
    const email = await cartEmail(candidate);
    if (!email) {
      skipped += 1;
      continue;
    }
    if (await hasOrdered(candidate, email)) {
      skipped += 1;
      continue;
    }
    const consent = await findValidConsent(email);
    if (!consent) {
      skipped += 1;
      continue;
    }
    const locale = consent.locale;
    const lines = await cartLines(candidate.cartId, locale);
    if (lines.length === 0) {
      skipped += 1;
      continue;
    }

    // Erst reservieren (eindeutig je Warenkorb und Stufe), dann senden: parallele Laeufe verschicken nichts doppelt.
    const [notice] = await db
      .insert(abandonedCartNotices)
      .values({ cartId: candidate.cartId, email: consent.email, consentId: consent.id, stage, sentAt: now })
      .onConflictDoNothing()
      .returning({ id: abandonedCartNotices.id });
    if (!notice) continue;

    const t = MAIL_TEXTS[locale];
    const shop = settings.shop.name;
    const token = signUnsubscribeToken(consent.id);
    try {
      await sendMarketingMail(
        {
          to: consent.email,
          locale,
          template: "marketing_abandoned_cart",
          subject: fill(stage === 1 ? t.cart.subject1 : t.cart.subject2, { shop }),
          heading: t.cart.heading,
          paragraphs: [stage === 1 ? t.cart.intro1 : t.cart.intro2],
          list: { title: t.cart.items, items: lines },
          button: { label: t.cart.button, url: shopUrl(locale, "/cart") },
          notes: [fill(t.cart.reason, { shop })],
          unsubscribe: {
            label: t.unsubscribe,
            hint: t.unsubscribeHint,
            url: unsubscribeUrl(locale, token),
            oneClickUrl: oneClickUnsubscribeUrl(locale, token),
          },
          entity: "cart",
          entityId: candidate.cartId,
        },
        settings,
      );
      sent += 1;
    } catch (err) {
      // Reservierung freigeben, damit der naechste Lauf es erneut versucht.
      await db.delete(abandonedCartNotices).where(eq(abandonedCartNotices.id, notice.id));
      skipped += 1;
      log("error", "abandoned_cart_mail_failed", { cartId: candidate.cartId, stage, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { sent, skipped };
};

export type AbandonedCartStats = { last30Days: { stage1: number; stage2: number }; total: number };

/** Versandte Erinnerungen (Verwaltung). */
export async function getAbandonedCartStats(now: Date = new Date()): Promise<AbandonedCartStats> {
  const db = await getDb();
  const since = new Date(now.getTime() - 30 * 24 * HOUR);
  const rows = await db
    .select({ stage: abandonedCartNotices.stage, recent: sql<number>`count(*) filter (where ${abandonedCartNotices.sentAt} >= ${tsParam(since)})::int`, n: sql<number>`count(*)::int` })
    .from(abandonedCartNotices)
    .groupBy(abandonedCartNotices.stage);
  const stage = (s: number) => rows.find((r) => r.stage === s);
  return {
    last30Days: { stage1: Number(stage(1)?.recent ?? 0), stage2: Number(stage(2)?.recent ?? 0) },
    total: rows.reduce((sum, r) => sum + Number(r.n), 0),
  };
}
