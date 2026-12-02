import type { Metadata } from "next";
import { headers } from "next/headers";
import { buttonVariants } from "@/components/ui/button";
import { localeFromPathname, pickLocale } from "@/i18n/alternates";
import { loadMessages, messageAt } from "@/i18n/messages";
import { PATHNAME_HEADER } from "@/lib/ui/csp";
import { ADMIN_ROUTES } from "@/lib/ui/routes";
import { readTheme } from "@/lib/ui/server";
import "@fontsource-variable/manrope";
import "@fontsource-variable/space-grotesk";
import "./globals.css";

export const metadata: Metadata = { title: "404", robots: { index: false, follow: false } };

/**
 * 404 fuer alles, was zu keiner Route passt. Steht ausserhalb der Sprach- und Verwaltungs-Layouts und
 * bringt deshalb ein eigenes <html> mit. Sprache: aus dem Pfad (/de/...), sonst aus Accept-Language;
 * unter /admin immer Deutsch.
 */
export default async function GlobalNotFound() {
  const [headerList, theme] = await Promise.all([headers(), readTheme()]);
  const pathname = headerList.get(PATHNAME_HEADER) ?? "/";
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");
  const locale = isAdmin ? "de" : (localeFromPathname(pathname) ?? pickLocale(headerList.get("accept-language")));
  const messages = await loadMessages(locale);
  const t = (key: string) => messageAt(messages.errors, key);

  return (
    <html lang={locale} data-theme={theme.attribute}>
      <body>
        <main className="mx-auto flex min-h-dvh max-w-prose-wide flex-col items-center justify-center gap-6 px-gutter py-section text-center">
          <p className="text-xs font-semibold tracking-eyebrow text-accent uppercase">404</p>
          <h1 className="font-display text-4xl font-medium tracking-display text-foreground sm:text-5xl">{t("notFound.title")}</h1>
          <p className="max-w-md text-lg text-muted-foreground">{t("notFound.text")}</p>
          {/* Bewusst ein normaler Link: der Wechsel in ein anderes Wurzel-Layout laedt die Seite ohnehin neu. */}
          <a href={isAdmin ? ADMIN_ROUTES.dashboard : `/${locale}`} className={buttonVariants({ size: "lg" })}>
            {isAdmin ? "Zur Übersicht" : t("notFound.home")}
          </a>
        </main>
      </body>
    </html>
  );
}
