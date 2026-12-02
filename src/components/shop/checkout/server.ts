import "server-only";
import { cookies } from "next/headers";
import { getLocale } from "next-intl/server";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";
import { runAction, type ActionResult } from "@/lib/ui/action";
import { CART_COOKIE } from "@/lib/ui/routes";
import { getClientIp, getCurrentUser, rateLimit } from "@/server/auth";
import type { OrderView, SessionUser } from "@/server/contracts";
import { getOrderByAccessToken, listOrdersForUser } from "@/server/orders";
import { normalizeErrorCode } from "./error-codes";

const CART_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** Klartext-Token des Warenkorbs aus dem Cookie (oder null). */
export async function readCartToken(): Promise<string | null> {
  const value = (await cookies()).get(CART_COOKIE)?.value;
  return value && value.length >= 16 && value.length <= 256 ? value : null;
}

/** Setzt bzw. verlaengert das Warenkorb-Cookie. Nur in Server Actions und Route Handlern aufrufen. */
export async function writeCartToken(token: string): Promise<void> {
  (await cookies()).set(CART_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: CART_COOKIE_MAX_AGE_SECONDS,
  });
}

export async function deleteCartToken(): Promise<void> {
  (await cookies()).delete(CART_COOKIE);
}

/** Sprache der laufenden Anfrage (Server Action oder Seite); unbekannte Werte fallen auf die Standardsprache. */
export async function requestLocale(): Promise<Locale> {
  try {
    const locale = await getLocale();
    return isLocale(locale) ? locale : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/**
 * Rate-Limit je Client-IP. Ist die IP nicht ermittelbar (kein Proxy-Header), teilen sich alle Anfragen
 * einen Zaehler; dafuer gilt das zwanzigfache Limit, damit ein einzelner Besucher nicht alle aussperrt.
 */
export async function rateLimitByIp(scope: string, limit: number, windowSeconds: number): Promise<void> {
  const ip = await getClientIp();
  await rateLimit(`${scope}:${ip}`, ip === "unknown" ? limit * 20 : limit, windowSeconds);
}

/** Angemeldeter Benutzer mit vollstaendiger Anmeldung (zweiter Faktor, falls aktiv) oder null. */
export async function currentVerifiedUser(): Promise<SessionUser | null> {
  const user = await getCurrentUser();
  return user && user.mfaVerified ? user : null;
}

export type OrderAccess = { order: OrderView; via: "token" | "owner" };

/**
 * Bestellung fuer die Kundenansicht: per Zugriffstoken (Gast, Link aus der Bestaetigung) ODER als
 * angemeldeter Besitzer. Liefert null, wenn weder das eine noch das andere zutrifft - der Aufrufer
 * antwortet dann mit 404 und verraet nicht, ob die Nummer existiert.
 */
export async function loadOrderForViewer(orderNumber: string, accessToken: string | null | undefined): Promise<OrderAccess | null> {
  const number = orderNumber.trim().toUpperCase();
  if (number === "" || number.length > 40) return null;

  if (accessToken) {
    const order = await getOrderByAccessToken(number, accessToken);
    if (order) return { order, via: "token" };
  }

  const user = await currentVerifiedUser();
  if (!user) return null;
  const own = (await listOrdersForUser(user.id)).find((order) => order.number.toUpperCase() === number);
  return own ? { order: own, via: "owner" } : null;
}

/** Wie runAction, gibt aber nur Fehlercodes zurueck, fuer die es im Shop eine Uebersetzung gibt. */
export async function runShopAction<T>(fn: () => Promise<T> | T): Promise<ActionResult<T>> {
  const result = await runAction(fn);
  return result.ok ? result : { ...result, code: normalizeErrorCode(result.code) };
}
