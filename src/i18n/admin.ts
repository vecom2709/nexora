import "server-only";
import { cookies } from "next/headers";
import { createTranslator } from "next-intl";
import { getCurrentUser } from "@/server/auth";
import {
  ADMIN_LOCALE_COOKIE_NAME,
  DEFAULT_ADMIN_LOCALE,
  adminMessageFallback,
  isAdminLocale,
  loadAdminMessages,
  type AdminLocale,
  type AdminTranslator,
} from "./admin-messages";

/**
 * Admin-i18n fuer Server Components, Server Actions und Route Handler.
 *
 *   const t = await getAdminTranslations("common");
 *   t("actions.save")                       // "Speichern" | "Salva"
 *   t("pagination.pageOf", { page, pages })  // ICU-Platzhalter
 *
 * Sprache: users.admin_locale des angemeldeten Kontos, sonst Cookie admin_locale, sonst Deutsch.
 * Client-Komponenten: useAdminTranslations() aus "@/i18n/admin-client" innerhalb von <AdminIntlProvider>.
 */

export {
  ADMIN_LOCALES,
  DEFAULT_ADMIN_LOCALE,
  isAdminLocale,
  loadAdminMessages,
  type AdminLocale,
  type AdminTranslator,
} from "./admin-messages";

const TIME_ZONE = "Europe/Rome";

/** Verwaltungssprache der aktuellen Anfrage. */
export async function getAdminLocale(): Promise<AdminLocale> {
  try {
    const user = await getCurrentUser();
    if (user && isAdminLocale(user.adminLocale)) return user.adminLocale;
  } catch {
    // Ohne Datenbank/Sitzung (z. B. Fehlerseite) gilt der Rueckfall.
  }
  const store = await cookies();
  const fromCookie = store.get(ADMIN_LOCALE_COOKIE_NAME)?.value;
  return isAdminLocale(fromCookie) ? fromCookie : DEFAULT_ADMIN_LOCALE;
}

/** Nachrichten mehrerer Namensraeume in der Verwaltungssprache (z. B. fuer den Client-Provider). */
export async function getAdminMessages(namespaces: readonly string[], locale?: AdminLocale) {
  const resolved = locale ?? (await getAdminLocale());
  return { locale: resolved, messages: await loadAdminMessages(resolved, namespaces) };
}

/** Uebersetzer fuer einen Namensraum der Verwaltung (messages/admin/<locale>/<namespace>.json). */
export async function getAdminTranslations(namespace: string, opts?: { locale?: AdminLocale }): Promise<AdminTranslator> {
  const { locale, messages } = await getAdminMessages([namespace], opts?.locale);
  const translator = createTranslator({
    locale,
    messages: messages as Record<string, never>,
    namespace: namespace as never,
    timeZone: TIME_ZONE,
    getMessageFallback: adminMessageFallback,
    onError: (error) => {
      if (process.env.NODE_ENV !== "production") console.warn(`[admin-i18n] ${error.message}`);
    },
  });
  return translator as unknown as AdminTranslator;
}
