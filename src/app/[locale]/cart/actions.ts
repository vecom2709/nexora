"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { cartQuantityErrorCode } from "@/components/shop/checkout/error-codes";
import { readCartToken, rateLimitByIp, requestLocale, runShopAction, writeCartToken } from "@/components/shop/checkout/server";
import type { ActionResult } from "@/lib/ui/action";
import { addToCart, applyDiscountCode, MAX_CART_QUANTITY, removeCartItem, updateCartItem } from "@/server/checkout";
import { DomainError } from "@/server/contracts";

/**
 * Server Actions des Warenkorbs. Der Warenkorb gehoert dem Inhaber des Cookies "cart" (Klartext-Token,
 * httpOnly); eine Anmeldung ist bewusst nicht noetig. Preise und Bestaende liest das Checkout-Modul
 * immer aus der Datenbank - vom Client kommen nur Varianten-ID und Menge.
 */

const variantIdSchema = z.uuid();
const addSchema = z.object({ variantId: variantIdSchema, quantity: z.number().int().min(1).max(MAX_CART_QUANTITY) });
const updateSchema = z.object({ variantId: variantIdSchema, quantity: z.number().int().min(0).max(MAX_CART_QUANTITY) });
const removeSchema = z.object({ variantId: variantIdSchema });
const discountSchema = z.object({ code: z.string().trim().max(64).nullable() });

/** Kopfzeile (Warenkorb-Zaehler) und alle Shop-Seiten neu rendern. */
function revalidateShop(): void {
  revalidatePath("/[locale]", "layout");
}

/**
 * Eingabe pruefen. Eine unzulaessige Menge wird als Mengenfehler gemeldet (quantity_limit -> "Hoechstmenge erreicht",
 * quantity_invalid), nicht als allgemeiner Validierungsfehler ohne verstaendlichen Text.
 */
function parseCartInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const code = cartQuantityErrorCode(parsed.error.issues);
  if (code) throw new DomainError(code, "Unzulaessige Menge", { maxQuantity: MAX_CART_QUANTITY });
  throw parsed.error;
}

async function requireCartToken(): Promise<string> {
  const token = await readCartToken();
  if (!token) throw new DomainError("cart_not_found", "Kein Warenkorb-Cookie vorhanden");
  return token;
}

export async function addToCartAction(input: { variantId: string; quantity: number }): Promise<ActionResult<{ itemCount: number }>> {
  return runShopAction(async () => {
    await rateLimitByIp("cart", 60, 60);
    const data = parseCartInput(addSchema, input);
    const locale = await requestLocale();
    const { cartToken, cart } = await addToCart(await readCartToken(), data.variantId, data.quantity, locale);
    // Auch bei bestehendem Warenkorb neu setzen: verlaengert die Laufzeit um 30 Tage.
    await writeCartToken(cartToken);
    revalidateShop();
    return { itemCount: cart.itemCount };
  });
}

/** Menge einer Position setzen; 0 entfernt sie. */
export async function updateCartItemAction(input: { variantId: string; quantity: number }): Promise<ActionResult<{ itemCount: number }>> {
  return runShopAction(async () => {
    await rateLimitByIp("cart", 60, 60);
    const data = parseCartInput(updateSchema, input);
    const token = await requireCartToken();
    const cart = await updateCartItem(token, data.variantId, data.quantity, await requestLocale());
    revalidateShop();
    return { itemCount: cart.itemCount };
  });
}

export async function removeCartItemAction(input: { variantId: string }): Promise<ActionResult<{ itemCount: number }>> {
  return runShopAction(async () => {
    await rateLimitByIp("cart", 60, 60);
    const data = removeSchema.parse(input);
    const token = await requireCartToken();
    const cart = await removeCartItem(token, data.variantId, await requestLocale());
    revalidateShop();
    return { itemCount: cart.itemCount };
  });
}

/** Rabattcode anwenden; `code: null` (oder leer) entfernt den Code. */
export async function applyDiscountAction(input: {
  code: string | null;
}): Promise<ActionResult<{ discountCode: string | null; discountCents: number }>> {
  return runShopAction(async () => {
    // Engeres Limit: verhindert das Durchprobieren von Codes.
    await rateLimitByIp("cart-discount", 10, 60);
    const data = discountSchema.parse(input);
    const token = await requireCartToken();
    const cart = await applyDiscountCode(token, data.code === "" ? null : data.code, await requestLocale());
    revalidateShop();
    return { discountCode: cart.discountCode, discountCents: cart.discountCents };
  });
}
