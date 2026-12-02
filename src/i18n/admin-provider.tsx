import "server-only";
import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getAdminMessages } from "./admin";

/**
 * Stellt Client-Komponenten der Verwaltung die Texte bereit (useAdminTranslations).
 * Nur die angegebenen Namensraeume werden an den Browser uebertragen; "common" ist immer dabei.
 *
 *   <AdminIntlProvider namespaces={["pricing"]}>
 *     <PricingRulesForm />
 *   </AdminIntlProvider>
 */
export async function AdminIntlProvider({ namespaces = [], children }: { namespaces?: readonly string[]; children: ReactNode }) {
  const { locale, messages } = await getAdminMessages(["common", ...namespaces]);
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Europe/Rome">
      {children}
    </NextIntlClientProvider>
  );
}
