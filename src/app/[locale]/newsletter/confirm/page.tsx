import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { AuthShell } from "@/components/shop/account/parts";
import { Alert } from "@/components/ui/alert";
import { localizedPath } from "@/i18n/alternates";
import { isLocale } from "@/lib/countries";
import { ConfirmForm } from "../_components/forms";
import { marketingTexts } from "../_lib/i18n";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: marketingTexts(locale, "confirm").metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/**
 * Bestaetigung der Newsletter-Anmeldung. Der Link aus der Mail fuehrt hierher; bestaetigt wird erst mit dem
 * Klick auf die Schaltflaeche (Link-Vorschauen und Sicherheitsscanner der Mailprogramme bestaetigen nichts).
 */
export default async function ConfirmPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const query = await searchParams;
  const raw = Array.isArray(query.token) ? query.token[0] : query.token;
  const token = typeof raw === "string" && raw.length >= 16 && raw.length <= 300 ? raw : null;
  const t = marketingTexts(locale, "confirm");
  return (
    <AuthShell title={t.title} description={token ? t.intro : undefined}>
      {token ? (
        <ConfirmForm token={token} button={t.button} successTitle={t.successTitle} successText={t.successText} />
      ) : (
        <Alert
          tone="warning"
          title={t.missingTitle}
          action={
            <Link href={localizedPath("/newsletter", locale)} className="font-medium underline underline-offset-4">
              {t.newsletterLink}
            </Link>
          }
        >
          {t.missingText}
        </Alert>
      )}
    </AuthShell>
  );
}
