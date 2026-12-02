"use client";

import { useLocale, useTranslations } from "next-intl";
import { DEFAULT_ADMIN_LOCALE, isAdminLocale, type AdminLocale, type AdminTranslator } from "./admin-messages";

/**
 * Admin-i18n in Client-Komponenten. Voraussetzung: ein umgebender <AdminIntlProvider namespaces={[...]}> (Server
 * Component aus "@/i18n/admin-provider"), der den benoetigten Namensraum laedt. Das Verwaltungs-Layout stellt
 * "common" bereit; Seiten mit eigenen Namensraeumen umschliessen ihre Client-Komponenten selbst.
 *
 *   const t = useAdminTranslations("common");
 *   <button>{t("actions.save")}</button>
 */
export function useAdminTranslations(namespace: string): AdminTranslator {
  return useTranslations(namespace as never) as unknown as AdminTranslator;
}

/** Aktive Verwaltungssprache ("de" | "it"). */
export function useAdminLocale(): AdminLocale {
  const locale = useLocale();
  return isAdminLocale(locale) ? locale : DEFAULT_ADMIN_LOCALE;
}
