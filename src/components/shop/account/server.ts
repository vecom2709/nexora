import "server-only";
import { getTranslations } from "next-intl/server";
import { DEFAULT_LOCALE, EU_COUNTRIES, countryName, isLocale, type Locale } from "@/lib/countries";
import { errorMessageKey } from "@/lib/ui/errors";
import type { OrderView } from "@/server/contracts";
import { listOrdersForUser } from "@/server/orders";

/**
 * Bestellung des angemeldeten Kontos oder null. OrderView enthaelt keinen Besitzer, deshalb wird ueber die
 * Bestellungen des Kontos gesucht - eine fremde oder unbekannte ID ergibt in beiden Faellen null.
 */
export async function findOwnOrder(userId: string, orderId: string): Promise<OrderView | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) return null;
  const orders = await listOrdersForUser(userId);
  return orders.find((order) => order.id === orderId.toLowerCase()) ?? null;
}

/** Laenderauswahl (EU) in der Sprache der Seite, alphabetisch. */
export function countryOptions(locale: Locale): { value: string; label: string }[] {
  return EU_COUNTRIES.map((code) => ({ value: code as string, label: countryName(code, locale) })).sort((a, b) =>
    a.label.localeCompare(b.label, locale),
  );
}

/** Kopfzeilen fuer personenbezogene Antworten der Route Handler: nie zwischenspeichern, nicht indexieren. */
export const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

/** Fehlerantwort eines Route Handlers als Klartext in der Sprache der Anfrage. */
export async function errorResponse(status: number, code: string, locale: string): Promise<Response> {
  let message = code;
  try {
    const t = await getTranslations({ locale: isLocale(locale) ? locale : DEFAULT_LOCALE, namespace: "errors" });
    message = t(errorMessageKey(code));
  } catch (error) {
    console.error("[account] Fehlertext konnte nicht geladen werden:", error);
  }
  return new Response(message, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

/** Nur ASCII-Buchstaben, Ziffern, Punkt, Binde- und Unterstrich - sicher fuer Content-Disposition. */
export function safeFilename(name: string, extension: string, fallback: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "")
    .slice(0, 150);
  if (clean === "") return `${fallback}.${extension}`;
  return clean.toLowerCase().endsWith(`.${extension}`) ? clean : `${clean}.${extension}`;
}
