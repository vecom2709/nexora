import type { ReactNode } from "react";
import type { RichTranslationValues, TranslationValues } from "next-intl";
import { mergeMessages } from "./messages";
import type { MessageTree } from "./namespaces";

/**
 * Texte der Verwaltung (Deutsch und Italienisch), ohne Sprache im Pfad.
 * Dateien: messages/admin/<locale>/<namespace>.json - jeder Namensraum in BEIDEN Sprachen mit identischen
 * Schluesseln (geprueft in src/i18n/admin.test.ts). Ein neuer Namensraum braucht keine Registrierung:
 * Datei in beiden Ordnern anlegen, fertig.
 *
 * Diese Datei ist rein (kein server-only), damit Tests und Server-Code sie nutzen koennen.
 */

export const ADMIN_LOCALES = ["de", "it"] as const;
export type AdminLocale = (typeof ADMIN_LOCALES)[number];
export const DEFAULT_ADMIN_LOCALE: AdminLocale = "de";
/** Cookie mit der Verwaltungssprache (gleicher Name wie in src/server/auth/admin-locale.ts). */
export const ADMIN_LOCALE_COOKIE_NAME = "admin_locale";

/** Namensraum = Dateiname ohne .json: Kleinbuchstaben, Ziffern, Bindestrich (kein Pfad). */
const NAMESPACE_PATTERN = /^[a-z][a-z0-9-]{0,40}$/;

export function isAdminLocale(value: unknown): value is AdminLocale {
  return typeof value === "string" && (ADMIN_LOCALES as readonly string[]).includes(value);
}

export function isAdminNamespace(value: string): boolean {
  return NAMESPACE_PATTERN.test(value);
}

/** Uebersetzer der Verwaltung (Server und Client gleich). Schluessel relativ zum Namensraum, ICU-Syntax. */
export type AdminTranslator = {
  (key: string, values?: TranslationValues): string;
  rich(key: string, values?: RichTranslationValues): ReactNode;
  has(key: string): boolean;
  raw(key: string): unknown;
};

/** Laedt einen Namensraum einer Sprache; fehlende Datei = leerer Baum. */
export async function loadAdminNamespace(locale: AdminLocale, namespace: string): Promise<MessageTree> {
  if (!isAdminLocale(locale)) throw new Error(`Unbekannte Verwaltungssprache: ${String(locale)}`);
  if (!isAdminNamespace(namespace)) throw new Error(`Ungueltiger Namensraum der Verwaltung: ${namespace}`);
  try {
    // Vorlage mit festem Praefix und Endung: der Bundler legt genau die Dateien unter messages/admin/ bei.
    const mod = (await import(`../../messages/admin/${locale}/${namespace}.json`)) as { default: MessageTree };
    return mod.default;
  } catch {
    return {};
  }
}

/**
 * Namensraeume einer Sprache, jeweils mit Rueckfall auf Deutsch fuer fehlende Schluessel.
 * Ergebnis: { [namespace]: MessageTree } - direkt als `messages` fuer next-intl verwendbar.
 */
export async function loadAdminMessages(locale: AdminLocale, namespaces: readonly string[]): Promise<Record<string, MessageTree>> {
  const unique = [...new Set(namespaces)];
  const entries = await Promise.all(
    unique.map(async (ns) => {
      const own = await loadAdminNamespace(locale, ns);
      if (locale === DEFAULT_ADMIN_LOCALE) return [ns, own] as const;
      const fallback = await loadAdminNamespace(DEFAULT_ADMIN_LOCALE, ns);
      return [ns, mergeMessages(fallback, own)] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** Fehlender Schluessel: Pfad statt Absturz (wird in Entwicklung zusaetzlich protokolliert). */
export function adminMessageFallback({ namespace, key }: { namespace?: string; key: string }): string {
  return namespace ? `${namespace}.${key}` : key;
}
