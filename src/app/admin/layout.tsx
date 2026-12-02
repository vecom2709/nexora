import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { ToastProvider } from "@/components/ui/toast";
import { getAdminLocale, getAdminTranslations } from "@/i18n/admin";
import { readTheme } from "@/lib/ui/server";
import "@fontsource-variable/manrope";
import "@fontsource-variable/space-grotesk";
import "../globals.css";

/** Icons kommen per Dateikonvention (src/app/icon.svg, src/app/apple-icon.png). */
export async function generateMetadata(): Promise<Metadata> {
  // Titelzusatz in der Verwaltungssprache des Kontos.
  const label = (await getAdminLocale()) === "it" ? "Amministrazione" : "Verwaltung";
  return {
    title: { default: label, template: `%s · ${label}` },
    robots: { index: false, follow: false, nocache: true },
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

/**
 * Wurzel-Layout der Verwaltung (Deutsch oder Italienisch je Konto bzw. Cookie, ohne next-intl-Routing). Der
 * Zugriffsschutz liegt im Layout der Gruppe (panel); die Anmeldung unter (auth) bleibt ohne Schutz erreichbar.
 */
export default async function AdminRootLayout({ children }: { children: ReactNode }) {
  const [theme, locale] = await Promise.all([readTheme(), getAdminLocale()]);
  // Meldungsbereich in der Verwaltungssprache (de/it) statt der deutschen Standardtexte des ToastProviders.
  const t = await getAdminTranslations("common", { locale });
  return (
    <html lang={locale} data-theme={theme.attribute}>
      <body>
        <ToastProvider regionLabel={t("toast.region")} dismissLabel={t("toast.dismiss")}>
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
