import "server-only";
import { cookies } from "next/headers";
import { WISHLIST_COOKIE } from "@/lib/ui/routes";
import { getCurrentUser } from "@/server/auth";
import type { WishlistOwner } from "@/server/contracts";
import { mergeGuestWishlist } from "@/server/wishlist";

const WISHLIST_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

/** Klartext-Token der Gast-Wunschliste aus dem Cookie (oder null). */
export async function readWishlistToken(): Promise<string | null> {
  const value = (await cookies()).get(WISHLIST_COOKIE)?.value;
  return value && value.length >= 16 && value.length <= 256 ? value : null;
}

/** Setzt bzw. verlaengert das Cookie (nur in Server Actions/Route Handlern). */
export async function writeWishlistToken(token: string): Promise<void> {
  (await cookies()).set(WISHLIST_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: WISHLIST_COOKIE_MAX_AGE_SECONDS,
  });
}

export async function deleteWishlistToken(): Promise<void> {
  (await cookies()).delete(WISHLIST_COOKIE);
}

/**
 * Inhaber der Wunschliste der laufenden Anfrage: angemeldeter Kunde (mit vollstaendiger Anmeldung) oder
 * Gast-Token. Ist ein Kunde angemeldet und noch ein Gast-Token vorhanden, wird die Gastliste uebernommen
 * (idempotent); `inAction` loescht dann auch das Cookie (in Server Components nicht moeglich).
 */
export async function currentWishlistOwner(opts: { inAction?: boolean } = {}): Promise<WishlistOwner | null> {
  const [user, token] = await Promise.all([getCurrentUser(), readWishlistToken()]);
  if (user && user.mfaVerified) {
    if (token) {
      await mergeGuestWishlist(token, user.id);
      if (opts.inAction) await deleteWishlistToken();
    }
    return { userId: user.id };
  }
  return token ? { token } : null;
}
