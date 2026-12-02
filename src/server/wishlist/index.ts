import "server-only";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { products, variants, wishlistItems, wishlists } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { hashToken, randomToken } from "@/server/auth";
import { getProductSummariesByIds, isShopVisible, shopVisibleCondition } from "@/server/catalog";
import { DomainError, type WishlistModule, type WishlistOwner, type WishlistView } from "@/server/contracts";

/**
 * Wunschliste: angemeldete Kunden ueber user_id, Gaeste ueber ein Cookie-Token (in der Datenbank nur als
 * SHA-256). Angezeigt werden nur im Shop sichtbare Produkte; ausgeblendete bleiben gespeichert und
 * erscheinen wieder, sobald das Produkt sichtbar ist.
 */

export const MAX_WISHLIST_ITEMS = 100;

const uuid = z.uuid();
const tokenSchema = z.string().min(16).max(256);
const localeSchema = z.enum(SUPPORTED_LOCALES);

type WishlistRow = typeof wishlists.$inferSelect;
type ParsedOwner = { userId: string } | { tokenHash: string };

function parseOwner(owner: WishlistOwner | null | undefined): ParsedOwner | null {
  if (!owner) return null;
  if ("userId" in owner) {
    const id = uuid.safeParse(owner.userId);
    return id.success ? { userId: id.data } : null;
  }
  const token = tokenSchema.safeParse(owner.token);
  return token.success ? { tokenHash: hashToken(token.data) } : null;
}

function parseLocale(locale: unknown): Locale {
  const parsed = localeSchema.safeParse(locale);
  if (!parsed.success) throw new DomainError("validation_failed", "Ungueltige Sprache", { field: "locale" });
  return parsed.data;
}

async function findList(db: DbOrTx, owner: ParsedOwner): Promise<WishlistRow | null> {
  const where = "userId" in owner ? eq(wishlists.userId, owner.userId) : eq(wishlists.tokenHash, owner.tokenHash);
  return (await db.select().from(wishlists).where(where).limit(1))[0] ?? null;
}

/** Liste des Kunden laden oder anlegen (parallele Aufrufe: der partielle Unique-Index entscheidet). */
async function ensureUserList(db: DbOrTx, userId: string): Promise<WishlistRow> {
  const existing = await findList(db, { userId });
  if (existing) return existing;
  await db.insert(wishlists).values({ userId }).onConflictDoNothing();
  const created = await findList(db, { userId });
  if (!created) throw new Error("Wunschliste konnte nicht angelegt werden");
  return created;
}

async function viewOf(db: DbOrTx, list: WishlistRow, locale: Locale): Promise<WishlistView> {
  const rows = await db
    .select({ productId: wishlistItems.productId, variantId: wishlistItems.variantId, addedAt: wishlistItems.createdAt })
    .from(wishlistItems)
    .where(eq(wishlistItems.wishlistId, list.id))
    .orderBy(desc(wishlistItems.createdAt), asc(wishlistItems.productId));
  if (rows.length === 0) return { id: list.id, items: [] };
  const summaries = new Map((await getProductSummariesByIds(rows.map((r) => r.productId), locale)).map((s) => [s.id, s]));
  const items: WishlistView["items"] = [];
  for (const row of rows) {
    const summary = summaries.get(row.productId);
    if (summary) items.push({ ...summary, addedAt: row.addedAt, variantId: row.variantId });
  }
  return { id: list.id, items };
}

export async function getWishlist(owner: WishlistOwner | null, locale: Locale): Promise<WishlistView | null> {
  const loc = parseLocale(locale);
  const parsed = parseOwner(owner);
  if (!parsed) return null;
  const db = await getDb();
  const list = await findList(db, parsed);
  return list ? viewOf(db, list, loc) : null;
}

/** IDs der gemerkten Produkte (fuer den Zustand der Merken-Schaltflaeche). */
export async function getWishlistProductIds(owner: WishlistOwner | null): Promise<Set<string>> {
  const parsed = parseOwner(owner);
  if (!parsed) return new Set();
  const db = await getDb();
  const list = await findList(db, parsed);
  if (!list) return new Set();
  const rows = await db.select({ productId: wishlistItems.productId }).from(wishlistItems).where(eq(wishlistItems.wishlistId, list.id));
  return new Set(rows.map((r) => r.productId));
}

export async function addToWishlist(
  owner: WishlistOwner | null,
  productId: string,
  opts: { variantId?: string | null; locale: Locale },
): Promise<{ token: string | null; wishlist: WishlistView }> {
  const loc = parseLocale(opts.locale);
  const id = uuid.safeParse(productId);
  if (!id.success) throw new DomainError("product_not_found", "Produkt nicht gefunden");
  const db = await getDb();

  const product = (
    await db
      .select({ id: products.id, status: products.status, complianceStatus: products.complianceStatus, approvalState: products.approvalState })
      .from(products)
      .where(eq(products.id, id.data))
      .limit(1)
  )[0];
  if (!product || !isShopVisible(product)) throw new DomainError("product_not_found", "Produkt nicht gefunden", { productId: id.data });

  // Variante nur uebernehmen, wenn sie zum Produkt gehoert und aktiv ist; sonst ohne Variante merken.
  let variantId: string | null = null;
  const wantedVariant = uuid.safeParse(opts.variantId);
  if (wantedVariant.success) {
    const variant = (
      await db
        .select({ id: variants.id })
        .from(variants)
        .where(and(eq(variants.id, wantedVariant.data), eq(variants.productId, id.data), eq(variants.active, true)))
        .limit(1)
    )[0];
    variantId = variant?.id ?? null;
  }

  let newToken: string | null = null;
  let list: WishlistRow | null = null;
  const parsed = parseOwner(owner);
  if (parsed && "userId" in parsed) {
    list = await ensureUserList(db, parsed.userId);
  } else {
    if (parsed) list = await findList(db, parsed);
    if (!list) {
      // Gast ohne (gueltige) Liste: neue Liste, Klartext-Token geht an den Aufrufer (Cookie).
      newToken = randomToken(32);
      const inserted = await db.insert(wishlists).values({ tokenHash: hashToken(newToken) }).returning();
      list = inserted[0] ?? null;
      if (!list) throw new Error("Wunschliste konnte nicht angelegt werden");
    }
  }

  const existing = (
    await db
      .select({ productId: wishlistItems.productId })
      .from(wishlistItems)
      .where(and(eq(wishlistItems.wishlistId, list.id), eq(wishlistItems.productId, id.data)))
      .limit(1)
  )[0];
  if (!existing) {
    const total = (await db.select({ n: count() }).from(wishlistItems).where(eq(wishlistItems.wishlistId, list.id)))[0]?.n ?? 0;
    if (total >= MAX_WISHLIST_ITEMS) throw new DomainError("wishlist_limit_reached", "Die Wunschliste ist voll", { max: MAX_WISHLIST_ITEMS });
  }
  await db
    .insert(wishlistItems)
    .values({ wishlistId: list.id, productId: id.data, variantId })
    .onConflictDoUpdate({ target: [wishlistItems.wishlistId, wishlistItems.productId], set: { variantId } });
  await db.update(wishlists).set({ updatedAt: new Date() }).where(eq(wishlists.id, list.id));
  return { token: newToken, wishlist: await viewOf(db, list, loc) };
}

export async function removeFromWishlist(owner: WishlistOwner, productId: string, locale: Locale): Promise<WishlistView> {
  const loc = parseLocale(locale);
  const parsed = parseOwner(owner);
  const db = await getDb();
  const list = parsed ? await findList(db, parsed) : null;
  if (!list) throw new DomainError("wishlist_not_found", "Wunschliste nicht gefunden");
  const id = uuid.safeParse(productId);
  if (id.success) {
    await db.delete(wishlistItems).where(and(eq(wishlistItems.wishlistId, list.id), eq(wishlistItems.productId, id.data)));
    await db.update(wishlists).set({ updatedAt: new Date() }).where(eq(wishlists.id, list.id));
  }
  return viewOf(db, list, loc);
}

/**
 * Nach der Anmeldung: Eintraege der Gastliste in die Kundenliste uebernehmen (bestehende bleiben, das Limit
 * gilt weiter) und die Gastliste loeschen. Idempotent - ein zweiter Aufruf findet keine Gastliste mehr.
 */
export async function mergeGuestWishlist(token: string, userId: string): Promise<void> {
  const parsedToken = tokenSchema.safeParse(token);
  const parsedUser = uuid.safeParse(userId);
  if (!parsedToken.success || !parsedUser.success) return;
  const tokenHash = hashToken(parsedToken.data);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const guest = await findList(tx, { tokenHash });
    if (!guest) return;
    const target = await ensureUserList(tx, parsedUser.data);
    if (target.id !== guest.id) {
      const guestItems = await tx
        .select()
        .from(wishlistItems)
        .where(eq(wishlistItems.wishlistId, guest.id))
        .orderBy(desc(wishlistItems.createdAt));
      const own = await tx.select({ productId: wishlistItems.productId }).from(wishlistItems).where(eq(wishlistItems.wishlistId, target.id));
      const ownIds = new Set(own.map((r) => r.productId));
      const space = Math.max(0, MAX_WISHLIST_ITEMS - ownIds.size);
      const toMove = guestItems.filter((item) => !ownIds.has(item.productId)).slice(0, space);
      if (toMove.length > 0) {
        await tx
          .insert(wishlistItems)
          .values(toMove.map((item) => ({ wishlistId: target.id, productId: item.productId, variantId: item.variantId, createdAt: item.createdAt })))
          .onConflictDoNothing();
        await tx.update(wishlists).set({ updatedAt: new Date() }).where(eq(wishlists.id, target.id));
      }
    }
    await tx.delete(wishlists).where(eq(wishlists.id, guest.id));
  });
}

/** Anzahl der sichtbaren Eintraege (z. B. Zaehler in der Kopfzeile). */
export async function countWishlistItems(owner: WishlistOwner | null): Promise<number> {
  const parsed = parseOwner(owner);
  if (!parsed) return 0;
  const db = await getDb();
  const list = await findList(db, parsed);
  if (!list) return 0;
  const rows = await db
    .select({ n: count() })
    .from(wishlistItems)
    .innerJoin(products, eq(products.id, wishlistItems.productId))
    .where(and(eq(wishlistItems.wishlistId, list.id), shopVisibleCondition()));
  return rows[0]?.n ?? 0;
}

const _contract: WishlistModule = { getWishlist, addToWishlist, removeFromWishlist, mergeGuestWishlist };
void _contract;
