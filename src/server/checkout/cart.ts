import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { cartItems, carts, productImages, productTranslations, products, variants } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { hashToken, randomToken } from "@/server/auth";
import { DomainError, type CartLine, type CartView, type VatClass } from "@/server/contracts";
import { getSettings } from "@/server/settings";
import { checkDiscount, findDiscountCode, normalizeDiscountCode } from "./discounts";
import { allocateDiscount, MAX_CART_QUANTITY } from "./pricing";
import { isPurchasableProduct } from "./visibility";

export type CartRow = typeof carts.$inferSelect;

/** Warenkorbposition mit allen Daten, die Preisbildung und Bestellanlage brauchen. */
export type PricedLine = CartLine & {
  vatClass: VatClass;
  unitWeightGrams: number;
  unitCostCents: number;
  supplierId: string | null;
  supplierSku: string | null;
};

export type CartState = {
  cartId: string;
  userId: string | null;
  lines: PricedLine[];
  /** Nur bestellbare Positionen; Summen, Rabatt, Gewicht und Steuer beziehen sich darauf. */
  orderable: PricedLine[];
  subtotalCents: number;
  weightGrams: number;
  discount: { code: string; cents: number } | null;
  /** Rabattanteil je variantId. */
  allocations: Map<string, number>;
};

const tokenSchema = z.string().min(16).max(256);
const localeSchema = z.enum(SUPPORTED_LOCALES);
const variantIdSchema = z.uuid();
const addQuantitySchema = z.number().int().min(1).max(MAX_CART_QUANTITY);
const setQuantitySchema = z.number().int().min(0).max(MAX_CART_QUANTITY);

function invalid(field: string): DomainError {
  return new DomainError("validation_failed", `Ungueltige Eingabe: ${field}`, { field });
}

function parseLocale(locale: unknown): Locale {
  const parsed = localeSchema.safeParse(locale);
  if (!parsed.success) throw invalid("locale");
  return parsed.data;
}

export async function findCartByToken(db: DbOrTx, cartToken: string | null | undefined): Promise<CartRow | null> {
  const parsed = tokenSchema.safeParse(cartToken);
  if (!parsed.success) return null;
  const rows = await db
    .select()
    .from(carts)
    .where(eq(carts.tokenHash, hashToken(parsed.data)))
    .limit(1);
  return rows[0] ?? null;
}

async function requireCart(db: DbOrTx, cartToken: string): Promise<CartRow> {
  const cart = await findCartByToken(db, cartToken);
  if (!cart) throw new DomainError("cart_not_found", "Warenkorb nicht gefunden");
  return cart;
}

/**
 * Laedt den Warenkorb mit aktuellen Preisen und Bestaenden aus der Datenbank.
 * `db` darf eine Transaktion sein; die Funktion oeffnet keine eigene Verbindung.
 */
export async function loadCartState(
  db: DbOrTx,
  cart: Pick<CartRow, "id" | "userId" | "discountCode">,
  locale: Locale,
  defaultLocale: Locale,
  now: Date = new Date(),
): Promise<CartState> {
  const rows = await db
    .select({ quantity: cartItems.quantity, variant: variants, product: products })
    .from(cartItems)
    .innerJoin(variants, eq(variants.id, cartItems.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(cartItems.createdAt), asc(cartItems.variantId));

  const productIds = [...new Set(rows.map((r) => r.product.id))];
  const translations = productIds.length
    ? await db
        .select({ productId: productTranslations.productId, locale: productTranslations.locale, name: productTranslations.name })
        .from(productTranslations)
        .where(inArray(productTranslations.productId, productIds))
    : [];
  const images = productIds.length
    ? await db
        .select({ productId: productImages.productId, url: productImages.url })
        .from(productImages)
        .where(inArray(productImages.productId, productIds))
        .orderBy(asc(productImages.position), asc(productImages.id))
    : [];

  const nameOf = (productId: string, slug: string): string => {
    const own = translations.filter((t) => t.productId === productId);
    const hit = own.find((t) => t.locale === locale) ?? own.find((t) => t.locale === defaultLocale) ?? own[0];
    return hit?.name ?? slug;
  };

  const lines: PricedLine[] = rows.map(({ quantity, variant, product }) => {
    // Nur im Shop sichtbare Produkte sind kaufbar (aktiv, Compliance ok, keine offene/abgelehnte Freigabe).
    const sellable = variant.active && isPurchasableProduct(product);
    const available = sellable && (variant.allowBackorder || variant.stock >= quantity);
    const maxQuantity = !sellable ? 0 : variant.allowBackorder ? null : Math.max(0, Math.min(MAX_CART_QUANTITY, variant.stock));
    return {
      variantId: variant.id,
      productId: product.id,
      productSlug: product.slug,
      name: nameOf(product.id, product.slug),
      variantTitle: variant.title,
      sku: variant.sku,
      imageUrl: images.find((i) => i.productId === product.id)?.url ?? null,
      quantity,
      unitPriceCents: variant.priceCents,
      lineTotalCents: variant.priceCents * quantity,
      available,
      maxQuantity,
      vatClass: product.vatClass,
      unitWeightGrams: variant.weightGrams,
      unitCostCents: variant.costCents,
      supplierId: product.supplierId,
      supplierSku: variant.supplierSku,
    };
  });

  const orderable = lines.filter((l) => l.available);
  const subtotalCents = orderable.reduce((sum, l) => sum + l.lineTotalCents, 0);
  const weightGrams = orderable.reduce((sum, l) => sum + l.unitWeightGrams * l.quantity, 0);

  let discount: CartState["discount"] = null;
  if (cart.discountCode && subtotalCents > 0) {
    const check = checkDiscount(await findDiscountCode(db, cart.discountCode), subtotalCents, now);
    if (check.ok && check.discountCents > 0) discount = { code: normalizeDiscountCode(check.row.code), cents: check.discountCents };
  }
  const allocations = allocateDiscount(
    orderable.map((l) => ({ key: l.variantId, amountCents: l.lineTotalCents })),
    discount?.cents ?? 0,
  );

  return { cartId: cart.id, userId: cart.userId, lines, orderable, subtotalCents, weightGrams, discount, allocations };
}

export function toCartView(state: CartState): CartView {
  return {
    id: state.cartId,
    lines: state.lines.map((l) => ({
      variantId: l.variantId,
      productId: l.productId,
      productSlug: l.productSlug,
      name: l.name,
      variantTitle: l.variantTitle,
      sku: l.sku,
      imageUrl: l.imageUrl,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      lineTotalCents: l.lineTotalCents,
      available: l.available,
      maxQuantity: l.maxQuantity,
    })),
    itemCount: state.lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotalCents: state.subtotalCents,
    discountCode: state.discount?.code ?? null,
    discountCents: state.discount?.cents ?? 0,
    weightGrams: state.weightGrams,
  };
}

/** Laedt Warenkorb und Zustand in einem Schritt (ausserhalb einer Transaktion). */
export async function loadCartStateByToken(cartToken: string, locale: Locale): Promise<CartState | null> {
  const settings = await getSettings();
  const db = await getDb();
  const cart = await findCartByToken(db, cartToken);
  if (!cart) return null;
  return loadCartState(db, cart, locale, settings.shop.defaultLocale);
}

async function viewOf(cart: CartRow, locale: Locale): Promise<CartView> {
  const settings = await getSettings();
  const db = await getDb();
  return toCartView(await loadCartState(db, cart, locale, settings.shop.defaultLocale));
}

/** Prueft Verkaufbarkeit und Bestandsgrenze fuer die gewuenschte Gesamtmenge. */
async function assertQuantityAllowed(db: DbOrTx, variantId: string, quantity: number): Promise<void> {
  const rows = await db
    .select({
      active: variants.active,
      stock: variants.stock,
      allowBackorder: variants.allowBackorder,
      status: products.status,
      complianceStatus: products.complianceStatus,
      approvalState: products.approvalState,
    })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(eq(variants.id, variantId))
    .limit(1);
  const v = rows[0];
  if (!v || !v.active || !isPurchasableProduct(v)) {
    throw new DomainError("variant_unavailable", "Artikel ist nicht verfuegbar", { variantId });
  }
  if (quantity > MAX_CART_QUANTITY) {
    throw new DomainError("quantity_limit", "Hoechstmenge je Artikel ueberschritten", { variantId, maxQuantity: MAX_CART_QUANTITY });
  }
  if (!v.allowBackorder) {
    if (v.stock <= 0) throw new DomainError("out_of_stock", "Artikel ist ausverkauft", { variantId });
    if (quantity > v.stock) {
      throw new DomainError("quantity_exceeds_stock", "Nicht genug Bestand", { variantId, maxQuantity: Math.min(v.stock, MAX_CART_QUANTITY) });
    }
  }
}

export async function getCart(cartToken: string | null, locale: Locale): Promise<CartView | null> {
  const loc = parseLocale(locale);
  const db = await getDb();
  const cart = await findCartByToken(db, cartToken);
  if (!cart) return null;
  return viewOf(cart, loc);
}

export async function addToCart(
  cartToken: string | null,
  variantId: string,
  quantity: number,
  locale: Locale,
): Promise<{ cartToken: string; cart: CartView }> {
  const loc = parseLocale(locale);
  const id = variantIdSchema.safeParse(variantId);
  if (!id.success) throw invalid("variantId");
  const qty = addQuantitySchema.safeParse(quantity);
  if (!qty.success) throw invalid("quantity");

  const db = await getDb();
  const existingCart = await findCartByToken(db, cartToken);
  const existingItem = existingCart
    ? (
        await db
          .select({ quantity: cartItems.quantity })
          .from(cartItems)
          .where(and(eq(cartItems.cartId, existingCart.id), eq(cartItems.variantId, id.data)))
          .limit(1)
      )[0]
    : undefined;
  const newQuantity = (existingItem?.quantity ?? 0) + qty.data;
  await assertQuantityAllowed(db, id.data, newQuantity);

  let token = cartToken ?? "";
  let cart = existingCart;
  if (!cart) {
    // Nur der Hash wird gespeichert; das Klartext-Token geht an den Aufrufer (Cookie).
    token = randomToken(32);
    const inserted = await db.insert(carts).values({ tokenHash: hashToken(token) }).returning();
    cart = inserted[0] ?? null;
    if (!cart) throw new Error("Warenkorb konnte nicht angelegt werden");
  }
  await db
    .insert(cartItems)
    .values({ cartId: cart.id, variantId: id.data, quantity: newQuantity })
    .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.variantId], set: { quantity: newQuantity } });
  await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cart.id));

  return { cartToken: token, cart: await viewOf(cart, loc) };
}

/** Menge setzen; 0 entfernt die Position. */
export async function updateCartItem(cartToken: string, variantId: string, quantity: number, locale: Locale): Promise<CartView> {
  const loc = parseLocale(locale);
  const id = variantIdSchema.safeParse(variantId);
  if (!id.success) throw invalid("variantId");
  const qty = setQuantitySchema.safeParse(quantity);
  if (!qty.success) throw invalid("quantity");
  if (qty.data === 0) return removeCartItem(cartToken, id.data, loc);

  const db = await getDb();
  const cart = await requireCart(db, cartToken);
  const item = (
    await db
      .select({ quantity: cartItems.quantity })
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.variantId, id.data)))
      .limit(1)
  )[0];
  if (!item) throw new DomainError("cart_item_not_found", "Position nicht im Warenkorb", { variantId: id.data });
  await assertQuantityAllowed(db, id.data, qty.data);
  await db
    .update(cartItems)
    .set({ quantity: qty.data })
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.variantId, id.data)));
  await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cart.id));
  return viewOf(cart, loc);
}

export async function removeCartItem(cartToken: string, variantId: string, locale: Locale): Promise<CartView> {
  const loc = parseLocale(locale);
  const id = variantIdSchema.safeParse(variantId);
  if (!id.success) throw invalid("variantId");
  const db = await getDb();
  const cart = await requireCart(db, cartToken);
  await db.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.variantId, id.data)));
  await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cart.id));
  return viewOf(cart, loc);
}

/** Rabattcode setzen (oder mit null/leer entfernen). Ungueltige Codes werden mit dem genauen Grund abgelehnt. */
export async function applyDiscountCode(cartToken: string, code: string | null, locale: Locale): Promise<CartView> {
  const loc = parseLocale(locale);
  const parsedCode = z.string().max(64).nullable().safeParse(code);
  if (!parsedCode.success) throw invalid("code");
  const settings = await getSettings();
  const db = await getDb();
  const cart = await requireCart(db, cartToken);

  const normalized = parsedCode.data === null ? "" : normalizeDiscountCode(parsedCode.data);
  let stored: string | null = null;
  if (normalized !== "") {
    const state = await loadCartState(db, { ...cart, discountCode: null }, loc, settings.shop.defaultLocale);
    const check = checkDiscount(await findDiscountCode(db, normalized), state.subtotalCents, new Date());
    if (!check.ok) throw new DomainError(check.reason, "Rabattcode nicht anwendbar", { code: normalized });
    stored = normalizeDiscountCode(check.row.code);
  }
  const updated = await db.update(carts).set({ discountCode: stored, updatedAt: new Date() }).where(eq(carts.id, cart.id)).returning();
  return viewOf(updated[0] ?? { ...cart, discountCode: stored }, loc);
}

/** Leert den Warenkorb (Positionen und Rabattcode), z. B. auf der Bestellbestaetigungsseite fuer Gaeste. */
export async function clearCart(cartToken: string): Promise<void> {
  const db = await getDb();
  const cart = await findCartByToken(db, cartToken);
  if (!cart) return;
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await db.update(carts).set({ discountCode: null, updatedAt: new Date() }).where(eq(carts.id, cart.id));
}
