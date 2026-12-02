import "server-only";
import { notFound } from "next/navigation";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";
import { DomainError, type SessionUser } from "@/server/contracts";
import { getClientIp, rateLimit, requireUserOrRedirect } from "@/server/auth";
import { loginHref } from "./next-path";

/** Wert, den getClientIp() ohne erkennbare Adresse liefert. */
const UNKNOWN_IP = "unknown";

/**
 * Rate-Limit je Client-IP fuer eine Server Action bzw. einen Route Handler dieses Bereichs.
 * Ohne erkennbare IP teilen sich alle Clients einen Zaehler; das Limit ist dann grosszuegiger.
 * Liefert die IP (fuer die Modulaufrufe, die sie protokollieren).
 */
export async function limitByIp(scope: string, limit: number, windowSeconds: number): Promise<string> {
  const ip = await getClientIp();
  const known = ip !== UNKNOWN_IP;
  await rateLimit(`ui:${scope}:ip:${ip}`, known ? limit : limit * 20, windowSeconds);
  return ip;
}

/** Zusaetzliches Limit je Konto fuer angemeldete Aktionen. */
export async function limitByUser(scope: string, userId: string, limit: number, windowSeconds: number): Promise<void> {
  await rateLimit(`ui:${scope}:user:${userId}`, limit, windowSeconds);
}

/** Textwert eines Formularfelds; fehlende Felder und Dateien ergeben "". */
export function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** Zustand eines Kontrollkaestchens. */
export function checked(formData: FormData, name: string): boolean {
  const value = formData.get(name);
  return value === "on" || value === "true" || value === "1";
}

/** Sprache aus dem versteckten Formularfeld "locale"; unbekannte Werte fallen auf die Standardsprache zurueck. */
export function formLocale(formData: FormData): Locale {
  const value = field(formData, "locale");
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/** Sprache aus den Routenparametern einer Seite; unbekannte Sprachen ergeben 404. */
export async function pageLocale(params: Promise<{ locale: string }>): Promise<Locale> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return locale;
}

/** Erster Wert eines Suchparameters. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Zugriffsschutz fuer Seiten des Kundenkontos: ohne Anmeldung (oder mit offenem zweiten Faktor)
 * zur Anmeldeseite, mit Ruecksprung auf `path` (Pfad ohne Sprachpraefix).
 */
export async function requireAccountUser(locale: Locale, path: string): Promise<SessionUser> {
  const target = loginHref(locale, path);
  return requireUserOrRedirect({ loginPath: target, mfaPath: target });
}

/**
 * Fuehrt einen Modulaufruf aus und uebersetzt modulinterne Fehlercodes in solche, fuer die der Shop
 * eine Meldung hat (Namensraum "errors").
 */
export async function withMappedErrors<T>(map: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof DomainError) {
      const mapped = map[error.code];
      if (mapped) throw new DomainError(mapped, error.message, error.details);
    }
    throw error;
  }
}
