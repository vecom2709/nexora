import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { UnsubscribeForm } from "@/app/[locale]/newsletter/_components/forms";
import { marketingTexts } from "@/app/[locale]/newsletter/_lib/i18n";
import { AuthShell } from "@/components/shop/account/parts";
import { Alert } from "@/components/ui/alert";
import { localizedPath } from "@/i18n/alternates";
import { isLocale } from "@/lib/countries";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: marketingTexts(locale, "unsubscribe").metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Abmeldung von Werbemails (Link in jeder Werbemail). Abgemeldet wird mit dem Klick auf die Schaltflaeche. */
export default async function UnsubscribePage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const query = await searchParams;
  const raw = Array.isArray(query.token) ? query.token[0] : query.token;
  const token = typeof raw === "string" && raw.length >= 16 && raw.length <= 300 ? raw : null;
  const t = marketingTexts(locale, "unsubscribe");
  return (
    <AuthShell title={t.title} description={token ? t.intro : undefined}>
      {token ? (
        <UnsubscribeForm token={token} button={t.button} successTitle={t.successTitle} successText={t.successText} />
      ) : (
        <Alert
          tone="warning"
          title={t.missingTitle}
          action={
            <Link href={localizedPath("/", locale)} className="font-medium underline underline-offset-4">
              {t.homeLink}
            </Link>
          }
        >
          {t.missingText}
        </Alert>
      )}
    </AuthShell>
  );
}
