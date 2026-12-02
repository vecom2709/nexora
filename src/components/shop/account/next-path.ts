import { stripLocale } from "@/i18n/alternates";
import type { Locale } from "@/lib/countries";
import { SHOP_ROUTES } from "@/lib/ui/routes";

/** Ziel nach der Anmeldung, wenn kein (gueltiges) next angegeben ist. */
export const DEFAULT_NEXT_PATH = SHOP_ROUTES.account;

/** Bereiche, in die nach der Shop-Anmeldung nie weitergeleitet wird. */
const BLOCKED_PREFIXES = ["/admin", "/api", "/_next", "/login", "/register"];

const ORIGIN = "http://internal.invalid";

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Steuerzeichen und Leerraum: Browser entfernen Tab/Zeilenumbruch beim Parsen einer URL. */
function hasControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

/**
 * Prueft den Parameter ?next= gegen Open Redirects und liefert einen internen Shop-Pfad OHNE Sprachpraefix
 * (inkl. Query, ohne Fragment), z. B. "/account/orders?page=2". Alles Zweifelhafte faellt auf `fallback` zurueck:
 * absolute und protokollrelative Adressen, Backslashes, Steuerzeichen, eingebettete Zugangsdaten,
 * Punkt-Segmente, Pfade in Verwaltung/API sowie die Anmeldeseiten selbst (Schleifen).
 */
export function safeNextPath(raw: unknown, fallback: string = DEFAULT_NEXT_PATH): string {
  if (typeof raw !== "string") return fallback;
  if (raw.length === 0 || raw.length > 512) return fallback;
  // Nur ein einzelner fuehrender Schraegstrich; "//host" und "/\host" verlassen die eigene Herkunft.
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (raw.includes("\\")) return fallback;
  if (hasControlOrSpace(raw)) return fallback;

  const queryStart = raw.search(/[?#]/);
  const rawPath = queryStart === -1 ? raw : raw.slice(0, queryStart);
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return fallback;
  }
  // Auch kodiert keine doppelten Schraegstriche, Backslashes, Steuerzeichen oder Punkt-Segmente.
  if (decodedPath.includes("//") || decodedPath.includes("\\") || hasControlOrSpace(decodedPath)) return fallback;
  if (decodedPath.split("/").some((segment) => segment === "." || segment === "..")) return fallback;

  let url: URL;
  try {
    url = new URL(raw, ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== ORIGIN || url.username !== "" || url.password !== "") return fallback;
  if (url.pathname.includes("//")) return fallback;

  // Vor und nach dem Entfernen der Sprache pruefen: "/admin" hat kein Sprachpraefix, "/de/login" schon.
  const pathname = stripLocale(url.pathname);
  for (const candidate of [url.pathname.toLowerCase(), pathname.toLowerCase()]) {
    if (BLOCKED_PREFIXES.some((prefix) => isUnder(candidate, prefix))) return fallback;
  }

  return `${pathname}${url.search}`;
}

/** Pfad ohne Sprachpraefix -> Pfad mit Sprache ("/account" -> "/de/account", "/" -> "/de"). */
export function localePath(locale: Locale, path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (normalized === "/") return `/${locale}`;
  return normalized.startsWith("/?") ? `/${locale}${normalized.slice(1)}` : `/${locale}${normalized}`;
}

/** Adresse der Anmeldeseite (mit Sprache) samt geprueftem Ruecksprungziel. */
export function loginHref(locale: Locale, next?: string): string {
  const target = next ? safeNextPath(next) : DEFAULT_NEXT_PATH;
  return `/${locale}/login?next=${encodeURIComponent(target)}`;
}

/** true, wenn der Referer aus der Verwaltung der eigenen Herkunft stammt (Abmelden -> /admin/login). */
export function isAdminReferer(referer: string | null, appOrigin: string): boolean {
  if (!referer) return false;
  try {
    const url = new URL(referer);
    return url.origin === appOrigin && isUnder(url.pathname, "/admin");
  } catch {
    return false;
  }
}
