"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimitByIp, requestLocale, runShopAction } from "@/components/shop/checkout/server";
import { currentWishlistOwner, writeWishlistToken } from "@/components/shop/product/wishlist-owner";
import type { ActionResult } from "@/lib/ui/action";
import { addToWishlist, removeFromWishlist } from "@/server/wishlist";

/**
 * Server Actions der Wunschliste. Berechtigung: Die Liste gehoert dem angemeldeten Kunden bzw. dem Inhaber
 * des Gast-Cookies "wishlist" - fremde Listen sind ueber die Actions nicht erreichbar. Wie beim Warenkorb
 * handelt es sich um persoenliche Merkdaten ohne geschaeftliche Wirkung; es entsteht kein Audit-Eintrag.
 */

const toggleSchema = z.object({
  productId: z.uuid(),
  variantId: z.uuid().nullish(),
  add: z.boolean(),
});

function revalidateWishlist(): void {
  revalidatePath("/[locale]/wishlist", "page");
}

export async function toggleWishlistAction(input: { productId: string; variantId?: string | null; add: boolean }): Promise<ActionResult<{ inWishlist: boolean; count: number }>> {
  return runShopAction(async () => {
    await rateLimitByIp("wishlist", 60, 60);
    const data = toggleSchema.parse(input);
    const locale = await requestLocale();
    const owner = await currentWishlistOwner({ inAction: true });
    if (data.add) {
      const { token, wishlist } = await addToWishlist(owner, data.productId, { variantId: data.variantId ?? null, locale });
      if (token) await writeWishlistToken(token);
      revalidateWishlist();
      return { inWishlist: true, count: wishlist.items.length };
    }
    if (!owner) return { inWishlist: false, count: 0 };
    const wishlist = await removeFromWishlist(owner, data.productId, locale);
    revalidateWishlist();
    return { inWishlist: false, count: wishlist.items.length };
  });
}

const removeSchema = z.object({ productId: z.uuid() });

/** Entfernen per Formular auf der Wunschlistenseite (funktioniert auch ohne JavaScript). */
export async function removeWishlistItemFormAction(formData: FormData): Promise<void> {
  const result = await runShopAction(async () => {
    await rateLimitByIp("wishlist", 60, 60);
    const data = removeSchema.parse({ productId: formData.get("productId") });
    const owner = await currentWishlistOwner({ inAction: true });
    if (!owner) return;
    await removeFromWishlist(owner, data.productId, await requestLocale());
  });
  if (!result.ok && result.code !== "wishlist_not_found") console.warn(`[wishlist] Entfernen fehlgeschlagen: ${result.code}`);
  revalidateWishlist();
}
