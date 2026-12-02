import type { Locale } from "@/lib/countries";
import { env } from "@/lib/env";

/** Oeffentliche Pfade des Marketing-Bereichs (mit Sprachpraefix). */
export const MARKETING_PATHS = {
  newsletter: "/newsletter",
  confirm: "/newsletter/confirm",
  unsubscribe: "/unsubscribe",
  oneClick: "/unsubscribe/one-click",
} as const;

export function appOrigin(): string {
  try {
    return new URL(env().APP_URL).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/** Absolute Shop-URL mit Sprachpraefix, z. B. shopUrl("it", "/cart") -> https://shop.example/it/cart. */
export function shopUrl(locale: Locale, path: string, query?: Record<string, string>): string {
  const url = new URL(`/${locale}${path === "/" ? "" : path}`, appOrigin());
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

export function confirmUrl(locale: Locale, token: string): string {
  return shopUrl(locale, MARKETING_PATHS.confirm, { token });
}

export function unsubscribeUrl(locale: Locale, token: string): string {
  return shopUrl(locale, MARKETING_PATHS.unsubscribe, { token });
}

export function oneClickUnsubscribeUrl(locale: Locale, token: string): string {
  return shopUrl(locale, MARKETING_PATHS.oneClick, { token });
}

/** Oeffentliche Feed-URL einer Sprache (Google Merchant Center: "geplanter Abruf"). */
export function feedUrl(locale: Locale): string {
  return new URL(`/feeds/google/${locale}.xml`, appOrigin()).toString();
}
